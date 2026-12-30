/**
 * Sprint 7: one click → all selected documents for a saved deal.
 * FINAL (Doc + PDF) when no approval is needed or it has been granted; otherwise DRAFT (watermarked Doc, no PDF)
 * plus an approval request in the Approvals tab (approval screen: Sprint 8).
 */

function apiGenerateDocs(dealId) {
  var user = requireUser_();
  var rec = findDeal_(dealId);
  if (!rec || !canAccessDeal(user, rec.created_by, getMaster_().Users)) throw new Error('Deal not found or no access.');
  return generateForDeal_(dealId, user);
}

/** Internal: generate for a deal (caller has already checked access). Used by Generate and by Approve. */
function generateForDeal_(dealId, user) {
  var m = getMaster_(true);
  var rec = findDeal_(dealId);
  var deal = migrateProposalDeal(JSON.parse(rec.input_json));
  var pm = withSnapshot(m, deal.pricingSnapshot);
  applyCountryDefaults(pm, deal);
  var ev = evaluateDeal(pm, deal, rec.created_by);
  var plan = planGeneration(deal, ev, rec.approval_status);
  if (!plan.ok) throw new Error(plan.reason);

  // stable document numbers per deal
  deal.docNos = deal.docNos || {};
  docNumbersNeeded(deal, plan.docTypes).forEach(function (t) { deal.docNos[t] = nextDocNo_(t); });

  var owner = rec.created_by;
  var ownerUser = (m.Users || []).filter(function (u) { return String(u.email).toLowerCase() === String(owner).toLowerCase(); })[0] || {};
  var shareWith = [owner].concat(managersAbove(m.Users, owner)).filter(Boolean);  // owner + every manager up the line (whole-team view)
  var ownerProfile = { name: ownerUser.name || user.name, email: owner, phone: ownerUser.phone || '' };

  var dealDocs = readRecords_('Documents').filter(function (d) { return d.deal_id === dealId; });
  deal.version = generationVersion(plan.mode, deal.version, dealDocs);  // re-made drafts get a new version
  archivePreviousVersions_(dealDocs, deal.version, plan.docTypes);
  plan.docTypes.forEach(function (t) { revokeOpenAcceptances_(dealId, t); });  // links to an older version stop working

  var results = [];
  var related = relatedNumbers(deal);
  var clientName = deal.client.shortName || deal.client.legalName;
  plan.docTypes.forEach(function (t) {
    var lang = docLanguage_(deal, t, pm);
    var data = buildDocData(t, pm, deal, ev.quote, { docNo: deal.docNos[t], docDate: new Date(), user: ownerProfile, related: related, language: lang });
    try {
      var r = generateDocument_(t, data, { clientName: clientName, version: deal.version, draft: plan.mode === 'DRAFT',
        language: lang, shareWith: shareWith });
      var tpl = getActiveTemplate_(t, lang);
      appendRecord_('Documents', { doc_no: deal.docNos[t], deal_id: dealId, doc_type: t, language: lang, version: deal.version,
        template_version: tpl.version, doc_file_id: r.docId, pdf_file_id: r.pdfId, created_by: user.email, created_at: new Date(),
        status: plan.mode === 'DRAFT' ? 'Draft' : 'Final' });
      results.push({ type: t, label: DOC_LABEL[t], docNo: deal.docNos[t], docUrl: r.docUrl, pdfUrl: r.pdfUrl, pdfId: r.pdfId, warnings: r.warnings });
    } catch (e) {
      results.push({ type: t, label: DOC_LABEL[t], docNo: deal.docNos[t], error: String(e.message || e) });
      notifyFailure_('Generating ' + DOC_LABEL[t] + ' for deal ' + dealId, e);
    }
  });

  // save deal: numbers, status, approval request
  deal.status = plan.status;
  deal.lastGeneratedAt = new Date().toISOString();
  var approval = rec.approval_status;
  var route = ev.approval || { level: 'SUPERADMIN' };
  // Open approval requests of this deal: carried to the new version if the prices are unchanged, otherwise closed
  // as Superseded so nobody approves outdated prices (a new request follows below when still needed).
  readRecords_('Approvals').filter(function (a) { return a.deal_id === dealId && !a.decision; }).forEach(function (a) {
    if (plan.mode === 'DRAFT' && approval === 'Pending') { a.version = deal.version; }
    else { a.decision = 'Superseded'; a.decided_at = new Date(); a.comment = 'Replaced by version ' + deal.version + (plan.mode === 'FINAL' ? ' (no approval needed)' : ' (prices or terms changed)'); }
    writeRecord_('Approvals', a, a._row);
  });
  if (plan.mode === 'DRAFT' && approval !== 'Pending') {
    appendRecord_('Approvals', { approval_id: newId_('A'), deal_id: dealId, version: deal.version, requested_by: user.email, requested_at: new Date(),
      reasons: ev.approvalReasons.join(' | '), decision: '', decided_by: '', decided_at: '', comment: '',
      level: route.level, approver_email: route.approverEmail || '', max_discount: route.maxDiscountPct || 0 });
    approval = 'Pending';
    if (String(route.approverEmail || '') !== String(user.email).toLowerCase()) notifyApprovers_(deal, ev, user, route);
  }
  if (route.level === 'SELF' && !selfApprovalLogged_(dealId, deal.version)) {
    // within the owner's own discount limit: no approval needed, but the exception is logged (decision 2026-12-19)
    appendRecord_('Approvals', { approval_id: newId_('A'), deal_id: dealId, version: deal.version, requested_by: user.email, requested_at: new Date(),
      reasons: ev.approvalReasons.join(' | '), decision: 'Within own limit', decided_by: rec.created_by, decided_at: new Date(),
      comment: 'Max discount ' + pctText_(route.maxDiscountPct) + ' within own limit ' + pctText_(route.ownerLimitPct), level: 'SELF',
      approver_email: route.approverEmail || '', max_discount: route.maxDiscountPct || 0 });
  }
  var newRec = dealRecord(deal, ev, user.email, new Date().toISOString(), rec);
  newRec.approval_status = ev.needsApproval ? approval : (route.level === 'SELF' ? 'Within own limit' : 'Not required');
  writeRecord_('Deals', newRec, rec._row);
  audit_('DOCS_GENERATED', { mode: plan.mode, docs: results.map(function (r) { return r.docNo + (r.error ? ' ERROR' : ''); }) }, dealId);

  generationEmails(deal, results, plan.mode).forEach(function (mail) {
    try {
      var opts = { to: owner, subject: mail.subject, body: mail.body, name: CONFIG.APP_NAME };
      if (mail.pdfIds.length) opts.attachments = mail.pdfIds.map(function (id) { return DriveApp.getFileById(id).getBlob(); });
      MailApp.sendEmail(opts);
    } catch (e) { console.warn('email failed: ' + e); notifyFailure_('Sending documents email for ' + dealId, e); }
  });

  return { mode: plan.mode, message: plan.reason, results: withoutDocLinks_(results, user), deal: deal, summary: dealSummary(newRec) };
}

/** Move files of earlier versions (and earlier drafts of this version) to _Archive and mark them Superseded. */
function archivePreviousVersions_(dealDocs, currentVersion, docTypes) {
  var archiveId = getProp_('FOLDER_ARCHIVE');
  var archive = archiveId ? DriveApp.getFolderById(archiveId) : null;
  docsToSupersede(dealDocs, currentVersion, docTypes).forEach(function (d) {
    if (archive) [d.doc_file_id, d.pdf_file_id].filter(String).forEach(function (id) { try { DriveApp.getFileById(id).moveTo(archive); } catch (e) { console.warn(e); } });
    d.status = 'Superseded';
    writeRecord_('Documents', d, d._row);
  });
}

/** Everyone – reps, managers and the Superadmin – sees PDF links only; Google Docs are never linked in the app (decision 2026-11-16). */
function withoutDocLinks_(list) {
  return list.map(function (r) { var c = JSON.parse(JSON.stringify(r)); c.docUrl = ''; return c; });
}

/** Documents of a deal (latest first) for the UI. */
function apiDealDocuments(dealId) {
  var user = requireUser_();
  var rec = findDeal_(dealId);
  if (!rec || !canAccessDeal(user, rec.created_by, getMaster_().Users)) throw new Error('No access.');
  return withoutDocLinks_(readRecords_('Documents').filter(function (d) { return d.deal_id === dealId; }).map(function (d) {
    return { docNo: d.doc_no, type: d.doc_type, label: DOC_LABEL[d.doc_type], version: Number(d.version), status: d.status,
      docUrl: d.doc_file_id ? 'https://docs.google.com/document/d/' + d.doc_file_id + '/edit' : '',
      pdfUrl: d.pdf_file_id ? 'https://drive.google.com/file/d/' + d.pdf_file_id + '/view' : '',
      createdAt: d.created_at instanceof Date ? d.created_at.toISOString() : String(d.created_at) };
  }).sort(function (a, b) { return b.version - a.version; }), user);
}

/** Email the approver (reporting manager or Superadmin) that a deal is waiting for approval. */
function notifyApprovers_(deal, ev, user, route) {
  var to = route && route.level === 'MANAGER' && route.approverEmail ? [route.approverEmail] : superadminEmails_();
  if (!to.length) return;
  var url = '';
  try { url = ScriptApp.getService().getUrl(); } catch (e) { /* not deployed */ }
  var body = approvalEmailBody(deal, ev, user, url, route);
  try { MailApp.sendEmail({ to: to.join(','), subject: 'Approval needed – ' + ((deal.client || {}).shortName || (deal.client || {}).legalName), body: body, name: CONFIG.APP_NAME }); }
  catch (e) { console.warn('approval email failed: ' + e); }
}

function selfApprovalLogged_(dealId, version) {
  return readRecords_('Approvals').some(function (a) { return a.deal_id === dealId && Number(a.version) === Number(version) && a.level === 'SELF'; });
}
function pctText_(f) { return (Math.round(Number(f || 0) * 1000) / 10) + '%'; }

/** Language for one document: the deal's language if an active template exists for it, otherwise English. */
function docLanguage_(deal, docType, master) {
  var want = deal.language || 'EN';
  return (availableLanguages(master)[docType] || []).indexOf(want) !== -1 ? want : 'EN';
}
