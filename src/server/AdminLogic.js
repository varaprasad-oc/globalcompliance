/**
 * Sprint 9: admin rules, price snapshots and language availability. Pure JS (Apps Script + Node tests).
 */

/** Tabs the Superadmin may edit in the app, with column types and the key column. */
var ADMIN_TABS = {
  Users: { key: 'email', bool: ['active'], numeric: ['discount_limit'] },
  Entities: { key: 'entity_id', bool: ['active'], numeric: [] },
  Countries: { key: 'country', bool: [], numeric: [] },
  Markets: { key: 'market', bool: [], numeric: ['discount'] },
  Currencies: { key: 'code', bool: [], numeric: ['fx_rate', 'rounding_step'] },
  Slabs: { key: 'label', bool: [], numeric: ['min_sites', 'max_sites', 'discount'] },
  Packages: { key: 'package', bool: ['active'], numeric: ['price_per_site_month', 'setup_fee', 'ecom_install_fee', 'overage_per_1000_receipts', 'receipts_included_per_site', 'display_order'] },
  PriceItems: { key: 'item_id', bool: ['active'], numeric: ['usd_price', 'display_order'] },
  CommsTiers: { key: 'tier_id', bool: ['active'], numeric: ['messages', 'list_usd', 'floor_usd', 'display_order'] },
  Features: { key: 'feature', bool: [], numeric: ['display_order'] },
  CommercialTerms: { key: 'key', bool: [], numeric: [] },
  Partners: { key: 'partner_id', bool: ['active'], numeric: ['commission_pct'] },
  SubProcessors: { key: 'name', bool: ['active'], numeric: ['display_order'] },
  Templates: { key: 'file_id', bool: ['active'], numeric: [] },
  AIPrompts: { key: 'key', bool: [], numeric: ['temperature'] },
  EmailTemplates: { key: 'template_key', bool: [], numeric: [] }
};

/** Pricing tabs frozen into each deal so old deals keep their prices after a price-list change. */
var PRICING_TABS = ['Markets', 'Currencies', 'Slabs', 'Packages', 'PriceItems', 'CommsTiers', 'CommercialTerms'];

/** Validate and type a row before saving. Returns {ok, row, errors}. */
function coerceAdminRow(tab, headers, obj, ctx) {
  var cfg = ADMIN_TABS[tab];
  if (!cfg) return { ok: false, errors: ['This tab cannot be edited in the app: ' + tab] };
  var errors = [], row = {};
  headers.forEach(function (h) {
    var v = obj[h];
    if (cfg.bool.indexOf(h) !== -1) v = v === true || String(v).toUpperCase() === 'TRUE';
    else if (cfg.numeric.indexOf(h) !== -1) {
      if (v === '' || v === null || v === undefined) v = '';
      else if (isNaN(Number(v))) errors.push(h + ' must be a number');
      else v = Number(v);
    } else v = v === undefined || v === null ? '' : String(v).trim();
    row[h] = v;
  });
  if (!row[cfg.key] && row[cfg.key] !== 0) errors.push(cfg.key + ' is required');
  if (tab === 'Users') {
    row.email = String(row.email).toLowerCase();
    row.manager_email = String(row.manager_email || '').toLowerCase();
    userRowErrors(row, (ctx && ctx.users) || null, {}).forEach(function (e) { errors.push(e); });
  }
  ['discount'].forEach(function (k) { if (k in row && row[k] !== '' && (row[k] < 0 || row[k] >= 1)) errors.push('discount must be between 0 and 0.99 (e.g. 0.25 for 25%)'); });
  if (tab === 'Currencies' && !(row.fx_rate > 0)) errors.push('fx_rate must be greater than 0');
  if (tab === 'CommsTiers' && row.floor_usd !== '' && row.list_usd !== '' && row.floor_usd > row.list_usd) errors.push('floor_usd cannot be above list_usd');
  if (tab === 'Features') ['Engagement', 'Loyalty', 'Advanced'].forEach(function (p) { if (p in row && ['Included', 'Not included', 'Add-on'].indexOf(row[p]) === -1) errors.push(p + ' must be Included, Not included or Add-on'); });
  if (tab === 'EmailTemplates') {
    if (EMAIL_TEMPLATE_KEYS.indexOf(row.template_key) === -1) errors.push('template_key must be one of ' + EMAIL_TEMPLATE_KEYS.join(', '));
    if (!String(row.subject || '').trim() || !String(row.body || '').trim()) errors.push('Subject and body are required');
    var bad = unknownEmailPlaceholders(row.template_key, row.subject, row.body);
    if (bad.length) errors.push('Unknown placeholder(s): ' + bad.map(function (b) { return '{' + b + '}'; }).join(', ') + '. Allowed: ' + EMAIL_VARS.common.concat(EMAIL_VARS[row.template_key] || []).map(function (b) { return '{' + b + '}'; }).join(' '));
  }
  if (tab === 'Templates' && ['PROPOSAL', 'ORDER_FORM', 'MSA'].indexOf(row.doc_type) === -1) errors.push('doc_type must be PROPOSAL, ORDER_FORM or MSA');
  if (tab === 'Templates' && ['EN', 'AR', 'BI'].indexOf(row.language) === -1) errors.push('language must be EN, AR or BI');
  return { ok: errors.length === 0, row: row, errors: errors };
}

/* ---------- users: onboarding rules (decision 2026-12-02) ---------- */

/** Active users who can be a reporting manager: Managers and Superadmins. */
function managerOptions(users) {
  return (users || []).filter(function (u) { return (u.role === 'Manager' || u.role === 'Superadmin') && isTrue(u.active); })
    .map(function (u) { return { email: String(u.email).toLowerCase(), name: u.name || u.email, role: u.role }; })
    .sort(function (a, b) { return a.name.localeCompare(b.name); });
}

/**
 * Required fields for a user (Admin "Add user" and "Request access"): email @optculture.com, name, role, region, phone;
 * a Rep must report to an active Manager/Superadmin. opts.request: only Rep or Manager can be requested.
 * users = current Users rows (null skips the manager-exists check). Returns a list of errors.
 */
function userRowErrors(row, users, opts) {
  opts = opts || {};
  var e = [], email = String(row.email || '').toLowerCase(), mgr = String(row.manager_email || '').toLowerCase();
  var roles = opts.request ? ['Rep', 'Manager'] : ['Rep', 'Manager', 'Superadmin'];
  if (!/^[^@\s]+@optculture\.com$/i.test(email)) e.push('User email must end with @optculture.com');
  if (String(row.name || '').trim().length < 2) e.push('Full name is required');
  if (roles.indexOf(row.role) === -1) e.push('Role must be ' + roles.join(' or '));
  if (!String(row.region || '').trim()) e.push('Region is required');
  if (String(row.phone || '').replace(/\D/g, '').length < 7 || /[^0-9+()\s.-]/.test(String(row.phone || ''))) e.push('A valid phone number is required (e.g. +971 50 123 4567)');
  if (mgr && !/@optculture\.com$/i.test(mgr)) e.push('Manager email must end with @optculture.com');
  if (mgr && mgr === email) e.push('A user cannot report to themselves');
  if (row.role === 'Rep' && !mgr) e.push('Please choose the reporting manager for this Rep');
  if (mgr && users && !managerOptions(users).some(function (m) { return m.email === mgr; })) e.push('Reporting manager must be an active Manager or Superadmin');
  if (row.discount_limit !== undefined && row.discount_limit !== '' && !(Number(row.discount_limit) >= 0 && Number(row.discount_limit) <= 100)) e.push('Discount limit must be a percentage between 0 and 100 (e.g. 10)');
  if (mgr && users && reportsTo(users, mgr, email)) e.push('Circular reporting: ' + mgr + ' already reports to ' + email);
  if (users && !opts.request) {
    var others = users.filter(function (u) { return String(u.email).toLowerCase() !== email && u.role === 'Superadmin' && isTrue(u.active); });
    if (!others.length && !(row.role === 'Superadmin' && isTrue(row.active))) e.push('At least one active Superadmin must remain');
  }
  return e;
}

/** Does `email` report (directly or indirectly) to `managerEmail`? */
function reportsTo(users, email, managerEmail) {
  var by = {}, seen = {};
  (users || []).forEach(function (u) { by[String(u.email).toLowerCase()] = String(u.manager_email || '').toLowerCase(); });
  var cur = by[String(email).toLowerCase()];
  while (cur && !seen[cur]) {
    if (cur === String(managerEmail).toLowerCase()) return true;
    seen[cur] = true; cur = by[cur];
  }
  return false;
}

/** Everyone above a user in the reporting line (direct manager first), stopping at loops. Used to share PDFs with the whole line. */
function managersAbove(users, email) {
  var by = {}, out = [], seen = {};
  (users || []).forEach(function (u) { by[String(u.email).toLowerCase()] = String(u.manager_email || '').toLowerCase(); });
  var cur = by[String(email || '').toLowerCase()];
  while (cur && !seen[cur]) { seen[cur] = true; out.push(cur); cur = by[cur]; }
  return out;
}

/** A manager's whole team: everyone reporting to them directly or through other managers (not the manager). */
function teamEmails(users, managerEmail) {
  var m = String(managerEmail || '').toLowerCase();
  return (users || []).map(function (u) { return String(u.email).toLowerCase(); }).filter(function (e) { return e !== m && reportsTo(users, e, m); });
}

/** Access requests: a pending request can be decided for 14 days. */
var ACCESS_REQUEST_DAYS = 14;
function accessRequestState(rec, now) {
  if (!rec) return 'NOT_FOUND';
  if (rec.status && rec.status !== 'Pending') return String(rec.status).toUpperCase();
  var t = Date.parse(rec.requested_at instanceof Date ? rec.requested_at.toISOString() : String(rec.requested_at || ''));
  if (isNaN(t) || new Date(now).getTime() - t > ACCESS_REQUEST_DAYS * 86400000) return 'EXPIRED';
  return 'PENDING';
}

/** The Users row created when a request is approved (edits = role/manager chosen by the Superadmin). */
function userRowFromRequest(req, edits) {
  edits = edits || {};
  var role = edits.role || req.role;
  return { email: String(req.email).toLowerCase(), name: req.name, role: role,
    manager_email: String(edits.manager_email !== undefined ? edits.manager_email : req.manager_email || '').toLowerCase(),
    region: req.region, phone: req.phone, active: true, title: req.title || '' };
}

/** Copy of the pricing tabs (stored with a deal at first save). */
function pricingSnapshot(master) {
  var s = { takenAt: new Date().toISOString() };
  PRICING_TABS.forEach(function (t) { s[t] = JSON.parse(JSON.stringify(master[t] || [])); });
  return s;
}

/** Master with the deal's frozen pricing tabs (non-pricing tabs stay current). */
function withSnapshot(master, snap) {
  if (!snap) return master;
  var m = {};
  Object.keys(master).forEach(function (k) { m[k] = master[k]; });
  PRICING_TABS.forEach(function (t) { if (snap[t]) m[t] = snap[t]; });
  return m;
}

/** Which languages have an active template per document type: {PROPOSAL: ['EN'], ...} */
function availableLanguages(master) {
  var out = { PROPOSAL: [], ORDER_FORM: [], MSA: [] };
  (master.Templates || []).forEach(function (t) {
    if (isTrue(t.active) && t.file_id && out[t.doc_type] && out[t.doc_type].indexOf(t.language) === -1) out[t.doc_type].push(t.language);
  });
  return out;
}

/** Arabic long date, e.g. "1 نوفمبر 2026": Arabic month names, Western digits (common in GCC contracts). */
function formatLongDateAr(d) {
  d = new Date(d);
  var months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
}

/**
 * Go-live readiness from master data + script properties. Returns [{level: 'BLOCKER'|'WARN'|'OK', item, detail}].
 */
function goLiveFindings(master, props) {
  var out = [];
  function add(level, item, detail) { out.push({ level: level, item: item, detail: detail || '' }); }
  ['MASTER_SHEET_ID', 'FOLDER_PROPOSALS', 'FOLDER_ORDER_FORMS', 'FOLDER_LEGAL', 'FOLDER_TEMPLATES', 'FOLDER_ARCHIVE'].forEach(function (k) {
    add(props[k] ? 'OK' : 'BLOCKER', 'Script property ' + k, props[k] ? '' : 'missing – run setupScriptProperties()');
  });
  add(props.GCP_PROJECT_ID ? 'OK' : 'WARN', 'Gemini (Vertex AI)', props.GCP_PROJECT_ID ? 'project ' + props.GCP_PROJECT_ID : 'not connected – reps must type the narrative');
  var langs = availableLanguages(master);
  ['PROPOSAL', 'ORDER_FORM', 'MSA'].forEach(function (t) { add(langs[t].indexOf('EN') !== -1 ? 'OK' : 'BLOCKER', 'English template ' + t, langs[t].indexOf('EN') !== -1 ? '' : 'no active EN template'); });
  (master.Templates || []).forEach(function (t) {
    if (isTrue(t.active) && /draft/i.test(String(t.version) + ' ' + String(t.notes))) add('WARN', 'Template ' + t.doc_type + ' ' + t.language + ' v' + t.version, 'still marked draft / pending legal review');
  });
  var users = master.Users || [];
  add(users.some(function (u) { return u.role === 'Superadmin' && isTrue(u.active); }) ? 'OK' : 'BLOCKER', 'Superadmin user', '');
  var reps = users.filter(function (u) { return u.role === 'Rep' && isTrue(u.active); });
  add(reps.length ? 'OK' : 'WARN', 'Sales reps added', reps.length + ' active rep(s)');
  users.forEach(function (u) {
    if (u.role === 'Rep' && !u.manager_email) add('WARN', 'Rep without manager', u.email);
    if (!/@optculture\.com$/i.test(String(u.email))) add('BLOCKER', 'User outside domain', u.email);
  });
  (master.Entities || []).filter(function (e) { return isTrue(e.active); }).forEach(function (e) {
    var gaps = ['signatory_name', 'signatory_title', 'address', 'courts_city'].filter(function (k) { return !e[k]; });
    if (e.type === 'Partner' && !e.reg_no) gaps.push('reg_no');
    if (gaps.length) add('WARN', 'Entity ' + e.entity_id + ' incomplete', 'missing ' + gaps.join(', '));
  });
  var terms = {};
  (master.CommercialTerms || []).forEach(function (r) { terms[r.key] = r.value; });
  ['tos_url', 'dpa_url', 'sla_url'].forEach(function (k) { add(terms[k] ? 'OK' : 'WARN', 'Online document link ' + k, terms[k] ? terms[k] + ' – confirm the page is live' : 'CommercialTerms.' + k + ' is empty (default link used)'); });
  if (!terms.optculture_logo_file_id) add('WARN', 'Logo', 'CommercialTerms.optculture_logo_file_id is empty');
  add(props.BACKUP_TRIGGER ? 'OK' : 'WARN', 'Daily backup', props.BACKUP_TRIGGER ? '' : 'run installTriggers()');
  return out;
}
