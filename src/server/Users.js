/**
 * User onboarding (decision 2026-12-02).
 *  - An @optculture.com person who is not set up yet sees a "Request access" form (name, role Rep/Manager, reporting
 *    manager for Reps, region, phone, title). The request is stored in AccessRequests and the Superadmin(s) get one email
 *    with Approve / Reject buttons.
 *  - Approve is one click: the link opens the team app; when the person opening it is signed in as an active Superadmin the
 *    user is activated at once. Anyone else (a colleague the email was forwarded to, a link scanner) is refused.
 *  - Requests are also listed on the Approvals screen, where the Superadmin can change the role / manager before approving.
 * Rules (required fields, manager list, whole-team visibility) live in AdminLogic.js and are tested in Node.
 */

var ACCESS_MAX_REQUESTS_PER_DAY = 3;
var APP_PUBLIC_URL = 'https://salestools.optculturecx.com';
// Team deployment ("Anyone within OptCulture"). Script property TEAM_EXEC_URL overrides it if the deployment ever changes.
var TEAM_EXEC_URL_DEFAULT = 'https://script.google.com/a/macros/optculture.com/s/AKfycbwKYpTw0Dd05z3gte-f9eSfAr8ycXRMw6lqpLMzurI-rUq4rvaH4xsTzekLg0vypcLy/exec';
function teamExecUrl_() { return getProp_('TEAM_EXEC_URL') || TEAM_EXEC_URL_DEFAULT; }

function accessSheet_() {
  var ss = getMasterSpreadsheet_(), sh = ss.getSheetByName('AccessRequests');
  if (!sh) {
    sh = ss.insertSheet('AccessRequests');
    sh.getRange(1, 1, 1, SEED.AccessRequests.headers.length).setValues([SEED.AccessRequests.headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

/** Signed-in Google account if it is @optculture.com (whether or not set up in Users). */
function domainEmail_() {
  var email = String(Session.getActiveUser().getEmail() || '').toLowerCase();
  if (!email || email.split('@')[1] !== CONFIG.ALLOWED_DOMAIN) throw new Error('Only @' + CONFIG.ALLOWED_DOMAIN + ' accounts can request access.');
  return email;
}

function regionOptions_(m) {
  var set = {};
  (m.Users || []).forEach(function (u) { if (u.region) set[String(u.region).trim()] = true; });
  (m.Markets || []).forEach(function (r) { if (r.market) set[String(r.market).trim()] = true; });
  return Object.keys(set).sort();
}

/** Data for the request form: the person's email, reporting managers, regions and any pending request. */
function apiAccessRequestForm() {
  var email = domainEmail_();
  var m = getMaster_();
  var existing = (m.Users || []).filter(function (u) { return String(u.email).toLowerCase() === email; })[0] || null;
  if (existing && isTrue(existing.active)) return { email: email, alreadyActive: true };
  accessSheet_();
  var pending = readRecords_('AccessRequests').filter(function (r) {
    return String(r.email).toLowerCase() === email && accessRequestState(r, new Date()) === 'PENDING';
  }).pop();
  return {
    email: email, managers: managerOptions(m.Users), regions: regionOptions_(m),
    prefill: existing ? { name: existing.name, role: existing.role === 'Superadmin' ? '' : existing.role, manager_email: existing.manager_email, region: existing.region, phone: existing.phone, title: existing.title } : null,
    pending: pending ? { requestedAt: pending.requested_at instanceof Date ? pending.requested_at.toISOString() : String(pending.requested_at), role: pending.role, manager: pending.manager_email } : null
  };
}

function apiRequestAccess(form) {
  var email = domainEmail_();
  form = form || {};
  var m = getMaster_();
  var existing = (m.Users || []).filter(function (u) { return String(u.email).toLowerCase() === email; })[0];
  if (existing && isTrue(existing.active)) throw new Error('You already have access. Please reload the page.');
  var row = { email: email, name: String(form.name || '').trim(), role: String(form.role || ''), manager_email: String(form.manager_email || '').trim().toLowerCase(),
    region: String(form.region || '').trim(), phone: String(form.phone || '').trim(), title: String(form.title || '').trim(), active: true };
  var errs = userRowErrors(row, m.Users, { request: true });
  if (errs.length) throw new Error(errs.join('; '));
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var token = newToken_(), id;
  try {
    accessSheet_();
    var now = new Date(), mine = readRecords_('AccessRequests').filter(function (r) { return String(r.email).toLowerCase() === email; });
    var today = mine.filter(function (r) { return now.getTime() - new Date(r.requested_at).getTime() < 86400000; });
    if (today.length >= ACCESS_MAX_REQUESTS_PER_DAY) throw new Error('You have already sent ' + today.length + ' requests today. Amith will review them shortly.');
    mine.filter(function (r) { return r.status === 'Pending'; }).forEach(function (r) {   // a new request replaces an older pending one
      r.status = 'Replaced'; r.decided_at = now; writeRecord_('AccessRequests', r, r._row);
    });
    id = 'AR-' + Utilities.formatDate(now, 'UTC', 'yyyyMMddHHmmss') + '-' + token.slice(0, 4);
    appendRecord_('AccessRequests', { request_id: id, token_hash: sha256Hex_(token), email: email, name: row.name, role: row.role, manager_email: row.manager_email,
      region: row.region, phone: row.phone, title: row.title, status: 'Pending', requested_at: now, decided_by: '', decided_at: '', note: '' });
  } finally {
    lock.releaseLock();
  }
  audit_('ACCESS_REQUESTED', { id: id, role: row.role, manager: row.manager_email });
  var admins = superadminEmails_();
  if (admins.length) {
    var mgr = (m.Users || []).filter(function (u) { return String(u.email).toLowerCase() === row.manager_email; })[0];
    var link = function (d) { return teamExecUrl_() + '?access=' + token + '&d=' + d; };
    var lines = [['Name', row.name], ['Email', email], ['Role', row.role], ['Reports to', mgr ? mgr.name + ' (' + row.manager_email + ')' : (row.manager_email || '—')],
      ['Region', row.region], ['Phone', row.phone], ['Title', row.title || '—']];
    var html = '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">' +
      '<p>' + htmlEsc_(row.name) + ' has asked for access to <b>' + CONFIG.APP_NAME + '</b>.</p>' +
      '<table style="border-collapse:collapse">' + lines.map(function (l) {
        return '<tr><td style="padding:4px 12px 4px 0;color:#666">' + l[0] + '</td><td style="padding:4px 0"><b>' + htmlEsc_(l[1]) + '</b></td></tr>';
      }).join('') + '</table>' +
      '<p style="margin:20px 0"><a href="' + link('approve') + '" style="background:#1a7f37;color:#fff;padding:10px 22px;border-radius:6px;text-decoration:none;font-weight:bold">Approve</a>' +
      ' &nbsp; <a href="' + link('reject') + '" style="background:#fff;color:#b42318;border:1px solid #b42318;padding:9px 20px;border-radius:6px;text-decoration:none">Reject</a></p>' +
      '<p style="color:#666;font-size:12px">Approve activates the user at once – it works only when you are signed in as a Superadmin. To change the role or manager first, open <b>Approvals</b> in the app. ' +
      'The request expires in ' + ACCESS_REQUEST_DAYS + ' days.</p><p style="color:#999;font-size:11px">This is a system-generated email from ' + CONFIG.APP_NAME + '.</p></div>';
    MailApp.sendEmail({ to: admins.join(','), replyTo: email, name: CONFIG.APP_NAME, subject: 'Access request: ' + row.name + ' (' + row.role + ')',
      body: row.name + ' (' + email + ') asked for access as ' + row.role + '.\nApprove: ' + link('approve') + '\nReject: ' + link('reject'), htmlBody: html });
  }
  return { ok: true };
}

function htmlEsc_(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

/**
 * Decide a request. by = Superadmin user; edits = {role, manager_email} (Approvals screen); returns {ok, message}.
 * find = function(rows) → the request row.
 */
function decideAccess_(find, decision, by, edits, note) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  var req, userRow, mail = null;
  try {
    accessSheet_();
    req = find(readRecords_('AccessRequests'));
    var state = accessRequestState(req, new Date());
    if (state === 'NOT_FOUND') return { ok: false, message: 'This request was not found. It may have been replaced by a newer request.' };
    if (state !== 'PENDING') return { ok: false, message: 'This request is already ' + state.toLowerCase() + (req.decided_by ? ' (by ' + req.decided_by + ')' : '') + '.' };
    if (decision === 'Approved') {
      userRow = userRowFromRequest(req, edits);
      var users = readRecords_('Users');
      var before = users.filter(function (u) { return String(u.email).toLowerCase() === userRow.email; })[0];
      var errs = userRowErrors(userRow, users.filter(function (u) { return u !== before; }), {});
      if (errs.length) return { ok: false, message: 'Cannot approve: ' + errs.join('; ') + '. Open Approvals in the app to fix the role or manager.' };
      writeRecord_('Users', userRow, before ? before._row : null);
      clearMasterCache_();
      appendRecord_('ChangeLog', { date: new Date(), raised_by: by.email, area: 'Users', change: (before ? 'Activated ' : 'Added ') + userRow.email + ' as ' + userRow.role +
        (userRow.manager_email ? ' reporting to ' + userRow.manager_email : '') + ' (access request ' + req.request_id + ')', gate_affected: '', status: 'Applied', sprint: '' });
    }
    req.status = decision; req.decided_by = by.email; req.decided_at = new Date(); req.note = note || '';
    if (decision === 'Approved') { req.role = userRow.role; req.manager_email = userRow.manager_email; }
    writeRecord_('AccessRequests', req, req._row);
  } finally {
    lock.releaseLock();
  }
  audit_('ACCESS_' + decision.toUpperCase(), { id: req.request_id, email: req.email });
  try {
    if (decision === 'Approved') {
      var mgr = (getMaster_().Users || []).filter(function (u) { return String(u.email).toLowerCase() === userRow.manager_email; })[0];
      MailApp.sendEmail({ to: req.email, cc: userRow.manager_email || '', name: CONFIG.APP_NAME, replyTo: by.email,
        subject: 'Your access to ' + CONFIG.APP_NAME + ' is ready',
        body: 'Dear ' + req.name + ',\n\nYour access to ' + CONFIG.APP_NAME + ' has been approved as ' + userRow.role + (mgr ? ', reporting to ' + mgr.name : '') + '.\n\n' +
          'Open the app: ' + APP_PUBLIC_URL + '\n(sign in with your @' + CONFIG.ALLOWED_DOMAIN + ' Google account)\n\n' +
          (mgr ? mgr.name + ' can now see your deals and documents.\n\n' : '') + 'This is a system-generated email from ' + CONFIG.APP_NAME + '.' });
    } else {
      MailApp.sendEmail({ to: req.email, name: CONFIG.APP_NAME, replyTo: by.email, subject: 'Your access request for ' + CONFIG.APP_NAME,
        body: 'Dear ' + req.name + ',\n\nYour access request was not approved' + (note ? ': ' + note : '.') + '\nPlease reply to this email if you have questions.\n\n' +
          'This is a system-generated email from ' + CONFIG.APP_NAME + '.' });
    }
  } catch (e) { console.error('access email failed', e); }
  return { ok: true, decision: decision, name: req.name, email: req.email, role: decision === 'Approved' ? userRow.role : req.role,
    message: decision === 'Approved' ? req.name + ' can now use the app as ' + userRow.role + '. They have been emailed' + (userRow.manager_email ? ' (their manager is copied).' : '.') : 'Request from ' + req.name + ' rejected. They have been emailed.' };
}

/** One-click link from the email: ?access=<token>&d=approve|reject. Only an active Superadmin may act. */
function accessDecisionPage_(token, d) {
  var res, u = getCurrentUser();
  if (!u.ok || u.role !== CONFIG.ROLES.SUPERADMIN) res = { ok: false, message: 'Only a Superadmin can approve access requests. Please open this link while signed in as amith@' + CONFIG.ALLOWED_DOMAIN + '.' };
  else if (!/^[0-9a-f]{64}$/.test(String(token || ''))) res = { ok: false, message: 'This link is not valid.' };
  else {
    var h = sha256Hex_(token);
    try { res = decideAccess_(function (rows) { return rows.filter(function (r) { return r.token_hash === h; })[0]; }, d === 'reject' ? 'Rejected' : 'Approved', u, null, ''); }
    catch (e) { res = { ok: false, message: e.message }; }
  }
  var html = '<!doctype html><html><head><base target="_top"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:Arial,sans-serif;background:#f5f6f8;margin:0;padding:40px 16px}' +
    '.c{max-width:520px;margin:auto;background:#fff;border-radius:10px;padding:28px;box-shadow:0 1px 4px rgba(0,0,0,.08)}h2{margin-top:0}a.b{display:inline-block;background:#1f3b73;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none}</style></head><body><div class="c">' +
    '<h2 style="color:' + (res.ok ? (res.decision === 'Approved' ? '#1a7f37' : '#b42318') : '#b42318') + '">' + (res.ok ? (res.decision === 'Approved' ? 'Access approved' : 'Request rejected') : 'Could not complete') + '</h2>' +
    '<p>' + htmlEsc_(res.message) + '</p><p><a class="b" href="' + APP_PUBLIC_URL + '">Open ' + CONFIG.APP_NAME + '</a></p></div></body></html>';
  return HtmlService.createHtmlOutput(html).setTitle(CONFIG.APP_NAME).addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** Approvals screen: pending access requests. */
function apiListAccessRequests() {
  requireUser_([CONFIG.ROLES.SUPERADMIN]);
  accessSheet_();
  return readAccessList_(getMaster_().Users || [], new Date()).reverse();  // newest first
}
function readAccessList_(users, now) {
  return readRecords_('AccessRequests').filter(function (r) { return accessRequestState(r, now) === 'PENDING'; }).map(function (r) {
    var mgr = users.filter(function (u) { return String(u.email).toLowerCase() === String(r.manager_email).toLowerCase(); })[0];
    return { requestId: r.request_id, email: r.email, name: r.name, role: r.role, managerEmail: r.manager_email, managerName: mgr ? mgr.name : '',
      region: r.region, phone: r.phone, title: r.title, requestedAt: r.requested_at instanceof Date ? r.requested_at.toISOString() : String(r.requested_at) };
  });
}

function apiDecideAccessRequest(requestId, decision, edits, note) {
  var u = requireUser_([CONFIG.ROLES.SUPERADMIN]);
  if (['Approved', 'Rejected'].indexOf(decision) === -1) throw new Error('Unknown decision');
  edits = edits || {};
  var clean = {};
  if (edits.role) { if (['Rep', 'Manager'].indexOf(edits.role) === -1) throw new Error('Role must be Rep or Manager (make someone Superadmin in Admin → Users)'); clean.role = edits.role; }
  if (edits.manager_email !== undefined) clean.manager_email = String(edits.manager_email || '').toLowerCase();
  var res = decideAccess_(function (rows) { return rows.filter(function (r) { return r.request_id === requestId; })[0]; }, decision, u, clean, String(note || '').slice(0, 500));
  if (!res.ok) throw new Error(res.message);
  return res;
}

/** Reporting-manager choices for the Approvals screen. */
function apiManagerOptions() {
  requireUser_([CONFIG.ROLES.SUPERADMIN]);
  return managerOptions(getMaster_().Users);
}
