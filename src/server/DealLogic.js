/**
 * Sprint 6: deal rules. Pure JS (Apps Script + Node tests).
 *
 * deal = {
 *   dealId, version, status,
 *   client: {...}, entityId,
 *   commercial: {...},                        // see Pricing.js / DocData.js
 *   docs: { PROPOSAL: true } | { ORDER_FORM: true, MSA: true },  msaExceptions: 'MSA §7 text',
 *   language: 'EN' | 'AR' | 'BI',
 *   proposal: { title, tagline, multiBrand, showConsulting },
 *   narrative: { notes, executiveSummary, journeys: [], multiBrandIntro },
 *   dpa: { hostingRegion, extraDataSubjects, extraDataTypes, sensitiveData }
 * }
 */

var DEAL_STATUS = { DRAFT: 'Draft', PENDING: 'Pending approval', APPROVED: 'Approved', REJECTED: 'Rejected', GENERATED: 'Generated',
  PROPOSAL_GENERATED: 'Proposal generated', CONTRACT_DRAFT: 'Contract draft', CONTRACT_GENERATED: 'Contract generated', SENT: 'Sent', WON: 'Won', LOST: 'Lost',
  ORDER_FORM_GENERATED: 'Order Form generated', ORDER_FORM_SENT: 'Order Form sent', ORDER_FORM_ACCEPTED: 'Order Form accepted',
  MSA_GENERATED: 'MSA generated', MSA_SENT: 'MSA sent' };

/**
 * Flow (decision 2026-11-21): [single stage since 2026-11-22] CONTRACT (Order Form; client accepts online or uploads a signed copy)
 * → MSA (standard MSA, deviations only in §7; client accepts or uploads) → Won. A client who already has an MSA, and every
 * top-up, is Won as soon as the Order Form is accepted. ToS, DPA and SLA are online documents incorporated by the MSA.
 */
var STAGE_DOCS = { PROPOSAL: ['PROPOSAL'], CONTRACT: ['ORDER_FORM'], MSA: ['MSA'] };
var GENERATED_STATUSES = ['Generated', 'Proposal generated', 'Contract generated', 'Sent', 'Won', 'Lost',
  'Order Form generated', 'Order Form sent', 'MSA generated', 'MSA sent'];

/** A proposal that has been generated (and possibly sent) can be converted to the contract stage. */
function canConvertToContract(deal, status) {
  return (deal.stage || 'PROPOSAL') === 'PROPOSAL' && ['Proposal generated', 'Sent'].indexOf(status) !== -1;
}

/** What the proposal said (kept at conversion so stage-2 changes can be shown). */
function proposalBaseline(deal, quote) {
  var com = JSON.parse(JSON.stringify(deal.commercial || {}));
  var prices = {}, comms = {};
  ((quote && quote.packages) || []).forEach(function (p) { prices[p.package] = p.finalPricePerSite; });
  ((quote && quote.comms) || []).forEach(function (c) { comms[c.id] = c.unitPrice; });
  return { takenAt: new Date().toISOString(), docNo: (deal.docNos || {}).PROPOSAL || '', commercial: com, prices: prices, comms: comms, currency: quote ? quote.currency : com.currency };
}

/** Human-readable differences between the proposal baseline and the current deal. */
function changesSinceProposal(master, base, deal, quote) {
  if (!base) return [];
  var out = [], b = base.commercial || {}, c = deal.commercial || {};
  var label = {};
  (master.PriceItems || []).forEach(function (i) { label[i.item_id] = i.label; });
  (master.CommsTiers || []).forEach(function (t) { label[t.tier_id] = 'Messaging up to ' + Number(t.messages).toLocaleString('en-US') + ' / month'; });
  var cur = (quote && quote.currency) || c.currency;
  function money(v) { return v === null || v === undefined || v === '' ? '—' : formatMoney(cur, v); }
  [['market', 'Market'], ['currency', 'Currency'], ['stores', 'Stores'], ['ecomSites', 'E-commerce sites']].forEach(function (f) {
    if (String(b[f[0]] == null ? '' : b[f[0]]) !== String(c[f[0]] == null ? '' : c[f[0]])) out.push(f[1] + ': ' + (b[f[0]] === '' || b[f[0]] == null ? '—' : b[f[0]]) + ' → ' + (c[f[0]] === '' || c[f[0]] == null ? '—' : c[f[0]]));
  });
  var bp = b.packages || [], cp = c.packages || [];
  cp.filter(function (p) { return bp.indexOf(p) === -1; }).forEach(function (p) { out.push('Package added: ' + p); });
  bp.filter(function (p) { return cp.indexOf(p) === -1; }).forEach(function (p) { out.push('Package removed: ' + p); });
  ((quote && quote.packages) || []).forEach(function (p) {
    var before = (base.prices || {})[p.package];
    if (before !== undefined && before !== p.finalPricePerSite) out.push(p.package + ' price / site / month: ' + money(before) + ' → ' + money(p.finalPricePerSite));
  });
  function addOnsOf(com, pkg) { return (com.addOnsByPackage && com.addOnsByPackage[pkg]) ? com.addOnsByPackage[pkg] : (com.addOns || []); }
  cp.filter(function (p) { return bp.indexOf(p) !== -1; }).forEach(function (p) {
    var was = addOnsOf(b, p), now = addOnsOf(c, p);
    now.filter(function (x) { return was.indexOf(x) === -1; }).forEach(function (x) { out.push((label[x] || x) + ' added to ' + p); });
    was.filter(function (x) { return now.indexOf(x) === -1; }).forEach(function (x) { out.push((label[x] || x) + ' removed from ' + p); });
  });
  var bo = {}, co = {};
  (b.oneTimeItems || []).forEach(function (i) { bo[i.id] = i.qty || 1; });
  (c.oneTimeItems || []).forEach(function (i) { co[i.id] = i.qty || 1; });
  Object.keys(co).forEach(function (id) { if (!(id in bo)) out.push('Optional service added: ' + (label[id] || id)); });
  Object.keys(bo).forEach(function (id) { if (!(id in co)) out.push('Optional service removed: ' + (label[id] || id)); });
  ((quote && quote.comms) || []).forEach(function (t) {
    var before = (base.comms || {})[t.id];
    if (before !== undefined && before !== t.unitPrice) out.push(label[t.id] + ': ' + money(before) + ' → ' + money(t.unitPrice));
  });
  return out;
}

/** Deal moved to stage 2: contract documents selected, Order Form package defaulted, proposal baseline kept. */
function convertToContract(deal, quote) {
  var d = JSON.parse(JSON.stringify(deal));
  d.proposalBaseline = proposalBaseline(deal, quote);
  d.stage = 'CONTRACT';
  d.status = DEAL_STATUS.CONTRACT_DRAFT;
  d.docs = { ORDER_FORM: true };
  d.commercial = d.commercial || {};
  if (!d.commercial.orderPackage || (d.commercial.packages || []).indexOf(d.commercial.orderPackage) === -1) d.commercial.orderPackage = (d.commercial.packages || [])[0];
  return d;
}

/** Market / contracting entity default from the Countries tab; currency is always the country's fixed currency. */
function applyCountryDefaults(master, deal) {
  deal.commercial = deal.commercial || {};
  var country = (master.Countries || []).filter(function (r) { return r.country === (deal.client || {}).country; })[0];
  if (!country) { if ((deal.client || {}).country) deal.commercial.currency = 'USD'; return deal; }
  if (!deal.commercial.market) deal.commercial.market = country.default_market;
  deal.commercial.currency = country.default_currency || 'USD';  // fixed per country (INR India, ZAR South Africa, USD others)
  if (!deal.entityId && country.entity_id) deal.entityId = country.entity_id;
  return deal;
}

/**
 * Contract stage (management MSA format, 2026-11-15):
 *  - NEW_MSA: first contract for a client → Order Form, then the MSA (two documents). The MSA incorporates the online
 *    ToS, DPA and SLA by link; the Order Form cites the Proposal and the MSA; the MSA cites the initial Order Form.
 *  - ORDER_ONLY: the client already has an MSA (saved on the client when a deal with an MSA was Won, or typed in
 *    "Existing MSA reference") → Order Form only, citing that MSA. deal.newMsa forces a new MSA.
 * deal.msa = { no, dealId, date } is filled by the server from the Clients tab.
 */
function existingMsa(deal) {
  var msa = deal.msa || {}, ref = String((deal.commercial || {}).msaRef || '').trim();
  if (msa.no && msa.dealId !== deal.dealId) return { no: msa.no, dpaNo: msa.dpaNo || '', dealId: msa.dealId || '', date: msa.date || '', source: 'client' };
  if (ref && ref !== (deal.docNos || {}).MSA) return { no: ref, dpaNo: '', dealId: '', date: '', source: 'manual' };
  var top = deal.topupOf || {};
  if (deal.dealType === 'TOPUP' && top.msaNo) return { no: top.msaNo, dpaNo: '', dealId: top.dealId || '', date: '', source: 'parent' };
  return null;
}

function contractMode(deal) {
  if (deal.stage !== 'CONTRACT' && deal.stage !== 'MSA') return null;
  if (deal.dealType === 'TOPUP') return 'ORDER_ONLY';  // a top-up is always an Order Form under the existing MSA
  return existingMsa(deal) && !deal.newMsa ? 'ORDER_ONLY' : 'NEW_MSA';
}

/** Numbers the documents should cite: the deal's own numbers, or the client's existing MSA for a standalone Order Form. */
function relatedNumbers(deal) {
  var rel = JSON.parse(JSON.stringify(deal.docNos || {}));
  if (contractMode(deal) === 'ORDER_ONLY') {
    rel.MSA = existingMsa(deal).no;
  }
  return rel;
}

/** MSA §7 exceptions that will be printed (only when an MSA is generated). Any text needs Superadmin approval. */
function msaExceptions(deal) {
  if (deal.stage !== 'MSA' || contractMode(deal) !== 'NEW_MSA') return '';
  var t = String(deal.msaExceptions || '').trim();
  return /^none\.?$/i.test(t) ? '' : t;
}

function selectedDocs(deal) {
  if (deal.stage === 'CONTRACT') return ['ORDER_FORM'];
  if (deal.stage === 'MSA') return ['MSA'];
  var d = deal.docs || {};
  var allowed = deal.stage ? STAGE_DOCS[deal.stage] : DOC_TYPES;
  return DOC_TYPES.filter(function (t) { return d[t] && allowed.indexOf(t) !== -1; });
}

/** Full check of a deal: quote, blocking errors, missing fields per selected document, approval need. */
function evaluateDeal(master, deal, ownerEmail) {
  var errors = [];
  var c = deal.client || {}, com = deal.commercial || {};
  if (!c.legalName) errors.push('Client legal name is required');
  if (!c.country) errors.push('Country is required');
  var web = String(c.website || '').trim();
  if (!web) errors.push('Client website is required (no website? enter dummy.com)');
  else if (!/^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(web)) errors.push('Client website must be a web address like clientbrand.com (no website? enter dummy.com)');
  var docs = selectedDocs(deal);
  if (!docs.length) errors.push('Select at least one document');
  if (deal.entityId && !(master.Entities || []).some(function (e) { return e.entity_id === deal.entityId; })) errors.push('Unknown contracting entity');
  if (docs.indexOf('ORDER_FORM') !== -1 && com.orderPackage && (com.packages || []).indexOf(com.orderPackage) === -1) {
    errors.push('Order Form package must be one of the quoted packages');
  }
  var c1 = c.businessContact || {}, c2 = c.billingContact || {};
  [c1.email, c2.email].forEach(function (e) { if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) errors.push('Invalid email: ' + e); });

  var quote = deal.dealType === 'TOPUP' ? buildTopupQuote(master, topupInput(deal)) : buildQuote(master, com);
  // Several packages may be compared, but only the one on the Order Form is printed – so only its prices can need approval.
  var aq = quote;
  if (quote.ok && deal.dealType !== 'TOPUP' && deal.stage === 'CONTRACT' && com.orderPackage && (com.packages || []).length > 1 && (com.packages || []).indexOf(com.orderPackage) !== -1) {
    var only = buildQuote(master, Object.assign({}, com, { packages: [com.orderPackage] }));
    if (only.ok) aq = only;
  }
  if (!quote.ok) errors = errors.concat(quote.errors);

  var missing = {};
  docs.forEach(function (t) { var mm = missingForDoc(t, deal); if (mm.length) missing[t] = mm; });

  return withApprovalRoute({
    ok: errors.length === 0,
    errors: errors,
    quote: quote.ok ? quote : null,
    missing: missing,
    readyToGenerate: errors.length === 0 && Object.keys(missing).length === 0,
    // MSA stage: prices were agreed in the accepted Order Form – only §7 exceptions can need approval
    needsApproval: quote.ok ? (deal.stage === 'MSA' ? false : aq.needsApproval) || !!msaExceptions(deal) : false,
    approvalReasons: quote.ok ? (deal.stage === 'MSA' ? [] : aq.approvalReasons).concat(msaExceptions(deal) ? ['MSA special terms / exceptions: ' + msaExceptions(deal)] : []) : [],
    msaExceptions: msaExceptions(deal),
    approvalItems: quote.ok ? (deal.stage === 'MSA' ? [] : (aq.approvalItems || [])).concat(msaExceptions(deal) ? [{ area: 'MSA special terms', item: '§7 Special Terms and Exceptions', referenceLabel: 'Standard MSA',
      reference: null, proposed: null, unit: '', diffPct: null, note: '', text: msaExceptions(deal) }] : []) : [],
    changesSinceProposal: quote.ok ? changesSinceProposal(master, deal.proposalBaseline, deal, quote) : [],
    contract: deal.stage === 'CONTRACT' || deal.stage === 'MSA' ? { mode: contractMode(deal), msa: existingMsa(deal), stage: deal.stage } : null
  }, master.Users, ownerEmail);
}

/**
 * Who approves (decision 2026-12-19). Every limit is a % discount from the STANDARD price (never stacked):
 * the biggest single discount on the deal decides. Within the owner's own limit → no approval (logged);
 * otherwise the first manager up the reporting line whose limit covers it; otherwise the Superadmin (Amith).
 * Lines with no standard price (WhatsApp credits), below-floor messaging and MSA §7 text always go to the Superadmin.
 */
function approvalRoute(users, ownerEmail, items) {
  var by = {};
  (users || []).forEach(function (u) { by[String(u.email).toLowerCase()] = u; });
  var maxDisc = 0, superOnly = [];
  (items || []).forEach(function (it) {
    if (it.text || it.diffPct === null || it.diffPct === undefined || /below floor/i.test(it.note || '')) superOnly.push(it.item);
    else maxDisc = Math.max(maxDisc, Math.round(-Number(it.diffPct) * 10000) / 10000);
  });
  var owner = by[String(ownerEmail || '').toLowerCase()];
  var sa = (users || []).filter(function (u) { return u.role === 'Superadmin' && isTrue(u.active); })[0] || {};
  var res = { maxDiscountPct: maxDisc, ownerLimitPct: owner ? discountLimit(owner) : 0, superadminOnly: superOnly };
  var toSuper = function () { return Object.assign(res, { level: 'SUPERADMIN', approverEmail: String(sa.email || '').toLowerCase(), approverName: sa.name || 'Amith' }); };
  if (!(items || []).length) return Object.assign(res, { level: 'NONE' });
  if (superOnly.length || !owner || owner.role === 'Superadmin') return toSuper();
  if (maxDisc <= res.ownerLimitPct + 1e-9) return Object.assign(res, { level: 'SELF', approverEmail: String(owner.email).toLowerCase(), approverName: owner.name || owner.email });
  var cur = String(owner.manager_email || '').toLowerCase(), seen = {};
  while (cur && by[cur] && !seen[cur]) {
    seen[cur] = true;
    var m = by[cur];
    if (m.role === 'Superadmin') break;
    if (isTrue(m.active) && maxDisc <= discountLimit(m) + 1e-9) return Object.assign(res, { level: 'MANAGER', approverEmail: cur, approverName: m.name || cur, approverLimitPct: discountLimit(m) });
    cur = String(m.manager_email || '').toLowerCase();
  }
  return toSuper();
}

/** May this user decide this pending approval? Superadmin: any. Manager: only those routed to them. */
function canDecideApproval(user, a) {
  if (!user || !user.ok) return false;
  if (user.role === 'Superadmin') return true;
  return user.role === 'Manager' && a.level === 'MANAGER' && String(a.approver_email || '').toLowerCase() === String(user.email).toLowerCase();
}

/** A user's own discount limit as a fraction (Users.discount_limit is entered as a percentage, e.g. 10). */
function discountLimit(u) {
  var v = Number(u && u.discount_limit);
  if (!(v > 0)) return 0;
  return Math.min(v > 1 ? v / 100 : v, 1);
}

/**
 * The owner's approval ladder for the live badges while typing a price: own limit, managers up the line, then Amith.
 * [{level, name, email, pct}] – pct as a fraction; the first step whose pct covers a discount approves it.
 */
function approvalLadder(users, ownerEmail) {
  var by = {};
  (users || []).forEach(function (u) { by[String(u.email).toLowerCase()] = u; });
  var owner = by[String(ownerEmail || '').toLowerCase()];
  var sa = (users || []).filter(function (u) { return u.role === 'Superadmin' && isTrue(u.active); })[0] || {};
  if (!owner) return [];
  if (owner.role === 'Superadmin') return [{ level: 'SUPERADMIN', name: owner.name || 'Amith', email: String(owner.email).toLowerCase(), pct: 1, self: true }];
  var out = [{ level: 'SELF', name: owner.name || owner.email, email: String(owner.email).toLowerCase(), pct: discountLimit(owner) }];
  var cur = String(owner.manager_email || '').toLowerCase(), seen = {};
  while (cur && by[cur] && !seen[cur]) {
    seen[cur] = true;
    var m = by[cur];
    if (m.role === 'Superadmin') break;
    if (isTrue(m.active)) out.push({ level: 'MANAGER', name: m.name || cur, email: cur, pct: discountLimit(m) });
    cur = String(m.manager_email || '').toLowerCase();
  }
  out.push({ level: 'SUPERADMIN', name: sa.name || 'Amith', email: String(sa.email || '').toLowerCase(), pct: 1 });
  return out;
}

/** Apply the route to an evaluation (only when the deal owner is known). */
function withApprovalRoute(ev, users, ownerEmail) {
  if (!ownerEmail || !users) return ev;
  ev.approvalLadder = approvalLadder(users, ownerEmail);
  if (!ev.needsApproval) { ev.approval = { level: 'NONE' }; return ev; }
  ev.approval = approvalRoute(users, ownerEmail, ev.approvalItems);
  if (ev.approval.level === 'SELF') ev.needsApproval = false;   // within the owner's own limit: no approval, but logged
  return ev;
}

/** May this user see / edit a deal owned by ownerEmail? Superadmin: all. Owner: yes. Manager: own team. */
function canAccessDeal(user, ownerEmail, users) {
  if (!user || !user.ok) return false;
  var owner = String(ownerEmail || '').toLowerCase();
  if (user.role === 'Superadmin') return true;
  if (owner === user.email) return true;
  if (user.role === 'Manager') {
    return reportsTo(users, owner, user.email);  // whole team, incl. reps of managers who report to this manager
  }
  return false;
}

/** Build the Deals-tab record for a deal. */
function dealRecord(deal, evaluation, userEmail, nowIso, existing) {
  var com = deal.commercial || {};
  return {
    deal_id: deal.dealId,
    created_at: existing ? existing.created_at : nowIso,
    created_by: existing ? existing.created_by : userEmail,
    updated_at: nowIso,
    status: deal.status || DEAL_STATUS.DRAFT,
    client_id: deal.clientId || '',
    client_name: (deal.client || {}).legalName || '',
    country: (deal.client || {}).country || '',
    market: com.market || '',
    currency: com.currency || '',
    entity_id: deal.entityId || '',
    stores: Number(com.stores || 0),
    ecom_sites: Number(com.ecomSites || 0),
    packages: (com.packages || []).join(', '),
    input_json: JSON.stringify(deal),
    quote_json: evaluation.quote ? JSON.stringify(evaluation.quote) : '',
    needs_approval: !!evaluation.needsApproval,
    approval_status: !evaluation.needsApproval ? ((evaluation.approval || {}).level === 'SELF' ? 'Within own limit' : 'Not required')
      : (existing && (existing.approval_status === 'Approved' || existing.approval_status === 'Pending') && existing.quote_json === JSON.stringify(evaluation.quote) &&
          _exceptionsOf(existing) === String(evaluation.msaExceptions || ''))
        ? existing.approval_status : 'Required',
    ai_draft_json: existing ? existing.ai_draft_json : '',
    final_text_json: JSON.stringify(deal.narrative || {}),
    version: Number(deal.version || 1)
  };
}

/** The exceptions text an existing deal record was approved with (approval is kept only while text and prices are unchanged). */
function _exceptionsOf(rec) {
  try { return msaExceptions(JSON.parse(rec.input_json || '{}')); } catch (e) { return ''; }
}

/** Summary row for deal lists and dashboards (value = first-year total of the Order Form package). */
function dealSummary(rec) {
  var q = null, d = {};
  try { q = rec.quote_json ? JSON.parse(rec.quote_json) : null; } catch (e) { q = null; }
  try { d = rec.input_json ? JSON.parse(rec.input_json) : {}; } catch (e) { d = {}; }
  var op = null;
  if (q && q.packages) {
    var name = (d.commercial || {}).orderPackage || (q.packages[0] || {}).package;
    op = q.packages.filter(function (p) { return p.package === name; })[0] || q.packages[0];
  }
  var value = op ? op.firstYearTotal + (d.stage === 'PROPOSAL' ? 0 : (q.optionalOneTimeTotal || 0)) : 0;
  return {
    dealId: rec.deal_id, clientName: rec.client_name, country: rec.country, packages: rec.packages,
    currency: rec.currency, status: rec.status, needsApproval: isTrue(rec.needs_approval), approvalStatus: rec.approval_status,
    createdBy: rec.created_by, createdAt: rec.created_at instanceof Date ? rec.created_at.toISOString() : String(rec.created_at || ''), updatedAt: rec.updated_at instanceof Date ? rec.updated_at.toISOString() : String(rec.updated_at || ''),
    version: Number(rec.version || 1),
    lastGeneratedAt: d.lastGeneratedAt || '',
    awaiting: (function () { var a = d.acceptance || {}, t = d.stage === 'MSA' ? 'MSA' : 'ORDER_FORM'; return a[t] && a[t].sentAt && !a[t].at ? { docType: t, sentAt: a[t].sentAt, to: a[t].to || '' } : null; })(),
    dealType: d.dealType || '', parentDealId: (d.topupOf || {}).dealId || '',
    referralPartnerId: d.referralPartnerId || '',
    stage: d.stage || '',
    orderPackage: op ? op.package : '',
    value: value,
    valueUsd: q && q.fxRate ? Math.round(value / q.fxRate) : 0,
    discountPct: op ? op.effectiveDiscountPct : 0,
    specialDiscountPct: op ? op.specialDiscountPct : 0
  };
}

/** Owner may move a generated deal along the sales pipeline. */
var PIPELINE_STATUSES = ['Sent', 'Won', 'Lost'];
/**
 * Manual status changes. Sent: a generated proposal. Lost: any generated or accepted deal. Won is set by the client's
 * acceptance (Order Form under an existing MSA / top-up, or the MSA); only the Superadmin can mark Won by hand.
 */
function canSetStatus(currentStatus, newStatus, isSuperadmin) {
  var open = GENERATED_STATUSES.concat([DEAL_STATUS.ORDER_FORM_ACCEPTED]);
  if (newStatus === 'Sent') return ['Proposal generated', 'Generated'].indexOf(currentStatus) !== -1;
  if (newStatus === 'Lost') return open.indexOf(currentStatus) !== -1 && currentStatus !== 'Lost';
  if (newStatus === 'Won') return !!isSuperadmin && open.indexOf(currentStatus) !== -1 && currentStatus !== 'Won';
  return false;
}

/** Can this document be sent to the client for acceptance now? (final documents of the current stage) */
function canSendForAcceptance(deal, status, docType) {
  if (docType === 'ORDER_FORM') return deal.stage === 'CONTRACT' && ['Order Form generated', 'Order Form sent', 'Contract generated'].indexOf(status) !== -1;
  if (docType === 'MSA') return deal.stage === 'MSA' && ['MSA generated', 'MSA sent'].indexOf(status) !== -1;
  return false;
}

/**
 * Client accepted (online or signed upload). Order Form: Won when the client already has an MSA (or it is a top-up),
 * otherwise the deal moves to the MSA stage. MSA: Won. info = { method, name, title, email, at, signedFileId, ref }.
 */
function applyAcceptance(deal, docType, info) {
  var d = JSON.parse(JSON.stringify(deal));
  d.acceptance = d.acceptance || {};
  d.acceptance[docType] = Object.assign({}, d.acceptance[docType] || {}, info, { status: info.method === 'upload' ? 'Signed copy uploaded' : 'Accepted online' });
  if (docType === 'ORDER_FORM') {
    if (contractMode(d) === 'ORDER_ONLY') { d.status = DEAL_STATUS.WON; }
    else { d.stage = 'MSA'; d.status = DEAL_STATUS.ORDER_FORM_ACCEPTED; d.docs = { MSA: true }; }
  } else if (docType === 'MSA') {
    d.status = DEAL_STATUS.WON;
  }
  return d;
}

/** Dashboard numbers from deal summaries (amounts in USD for comparability). now = Date for the monthly window. */
function dashboardStats(summaries, users, now, opts) {
  opts = opts || {};
  now = now ? new Date(now) : new Date();
  var staleDays = Number(opts.staleDays || 60), periodDays = Number(opts.periodDays || 0);
  var daysSince = function (iso) { var t = Date.parse(iso || ''); return isNaN(t) ? 0 : Math.floor((now - t) / 86400000); };
  var allRows = summaries;
  if (periodDays) summaries = summaries.filter(function (sm) { return daysSince(sm.lastGeneratedAt || sm.updatedAt || sm.createdAt) <= periodDays; });
  var nameOf = {};
  (users || []).forEach(function (u) { nameOf[String(u.email).toLowerCase()] = u.name; });
  var s = { deals: summaries.length, pipelineUsd: 0, wonUsd: 0, pendingApprovals: 0, avgDiscountPct: 0, winRate: null, conversionRate: null,
    topups: { count: 0, openUsd: 0, wonUsd: 0 },
    byStatus: {}, byRep: {}, byCountry: {}, byPackage: {}, funnel: [], byMonth: [], topOpen: [], stale: [], staleDays: staleDays, periodDays: periodDays, actions: { toConvert: [], pending: [], notSent: [], rejected: [], awaitingClient: [], withLegal: [] } };
  var discSum = 0, discN = 0;
  function add(map, key, sm) {
    key = key || '—';
    map[key] = map[key] || { count: 0, valueUsd: 0 };
    map[key].count++; map[key].valueUsd += sm.valueUsd || 0;
  }
  var f = { draft: 0, sent: 0, msa: 0, won: 0, lost: 0 };
  var mini = function (sm) { return { dealId: sm.dealId, clientName: sm.clientName, valueUsd: sm.valueUsd, status: sm.status, owner: nameOf[String(sm.createdBy).toLowerCase()] || sm.createdBy, approver: sm.approverName || '' }; };
  summaries.forEach(function (sm) {
    var open = sm.status !== 'Won' && sm.status !== 'Lost';
    if (open) s.pipelineUsd += sm.valueUsd || 0;
    if (sm.status === 'Won') s.wonUsd += sm.valueUsd || 0;
    if (sm.dealType === 'TOPUP') { s.topups.count++; if (sm.status === 'Won') s.topups.wonUsd += sm.valueUsd || 0; else if (open) s.topups.openUsd += sm.valueUsd || 0; }
    if (sm.approvalStatus === 'Pending') s.pendingApprovals++;
    if (sm.orderPackage) { discSum += sm.discountPct || 0; discN++; }
    add(s.byStatus, sm.status, sm);
    add(s.byRep, nameOf[String(sm.createdBy).toLowerCase()] || sm.createdBy, sm);
    add(s.byCountry, sm.country, sm);
    add(s.byPackage, sm.orderPackage, sm);
    var stage = sm.stage || 'CONTRACT';
    if (sm.status === 'Won') f.won++;
    else if (sm.status === 'Lost') f.lost++;
    else if (stage === 'MSA') f.msa++;
    else if (sm.status === 'Order Form sent') f.sent++;
    else f.draft++;
    if (sm.approvalStatus === 'Pending') s.actions.pending.push(mini(sm));
    if (['Contract generated', 'Order Form generated', 'MSA generated'].indexOf(sm.status) !== -1) s.actions.notSent.push(mini(sm));
    if (sm.awaiting) s.actions.awaitingClient.push(Object.assign(mini(sm), { docType: sm.awaiting.docType, days: daysSince(sm.awaiting.sentAt) }));
    if (stage === 'MSA' && ['Order Form accepted', 'MSA generated', 'Pending approval', 'Rejected'].indexOf(sm.status) !== -1) s.actions.withLegal.push(mini(sm));
    if (sm.status === 'Rejected') s.actions.rejected.push(mini(sm));
  });
  // Exceptions (any discount from the standard price) versus what is live (Won) – decision 2026-12-19
  var EXC = [['SELF', 'Within own limit (no approval)'], ['REQUIRED', 'Not yet sent for approval'], ['MANAGER', 'Waiting – reporting manager'], ['SUPERADMIN', 'Waiting – Amith'],
    ['APPROVED', 'Approved'], ['REJECTED', 'Rejected']];
  var eb = {};
  EXC.forEach(function (x) { eb[x[0]] = { key: x[0], label: x[1], count: 0, valueUsd: 0, deals: [] }; });
  s.live = { count: 0, valueUsd: 0, withException: 0, withExceptionUsd: 0 };
  summaries.forEach(function (sm) {
    var st = sm.approvalStatus, k = st === 'Within own limit' ? 'SELF' : st === 'Required' ? 'REQUIRED' : st === 'Pending' ? (sm.approvalLevel === 'MANAGER' ? 'MANAGER' : 'SUPERADMIN')
      : st === 'Approved' ? 'APPROVED' : st === 'Rejected' ? 'REJECTED' : '';
    if (sm.status === 'Won') {
      s.live.count++; s.live.valueUsd += sm.valueUsd || 0;
      if (k) { s.live.withException++; s.live.withExceptionUsd += sm.valueUsd || 0; }
    }
    if (!k || sm.status === 'Lost') return;
    eb[k].count++; eb[k].valueUsd += sm.valueUsd || 0;
    if (eb[k].deals.length < 8) eb[k].deals.push(Object.assign(mini(sm), { discountPct: sm.specialDiscountPct || 0, approver: sm.approverName || '' }));
  });
  s.exceptions = EXC.map(function (x) { return eb[x[0]]; });

  // partner performance (Superadmin only: opts.partners is passed for Superadmin)
  if (opts.partners) {
    var pName = {};
    opts.partners.forEach(function (p) { pName[p.partner_id] = p.name; });
    s.byPartner = {};
    summaries.forEach(function (sm) {
      if (!sm.referralPartnerId) return;
      var k = pName[sm.referralPartnerId] || sm.referralPartnerId;
      var r = s.byPartner[k] = s.byPartner[k] || { deals: 0, open: 0, won: 0, lost: 0, pipelineUsd: 0, wonUsd: 0, winRate: null };
      r.deals++;
      if (sm.status === 'Won') { r.won++; r.wonUsd += sm.valueUsd || 0; }
      else if (sm.status === 'Lost') r.lost++;
      else { r.open++; r.pipelineUsd += sm.valueUsd || 0; }
    });
    Object.keys(s.byPartner).forEach(function (k) { var r = s.byPartner[k]; r.winRate = (r.won + r.lost) ? Math.round(r.won / (r.won + r.lost) * 1000) / 1000 : null; });
  }
  s.avgDiscountPct = discN ? Math.round(discSum / discN * 1000) / 1000 : 0;
  s.winRate = (f.won + f.lost) ? Math.round(f.won / (f.won + f.lost) * 1000) / 1000 : null;
  var reachedClient = f.sent + f.msa + f.won;  // Order Form acceptance rate = accepted ÷ sent
  s.conversionRate = reachedClient ? Math.round((f.msa + f.won) / reachedClient * 1000) / 1000 : null;
  s.funnel = [['Draft / approval', f.draft], ['Order Form sent', f.sent], ['MSA stage', f.msa], ['Won', f.won], ['Lost', f.lost]]
    .map(function (x) { return { label: x[0], count: x[1] }; });
  // monthly trend: 6 months, or 12 for long periods
  var months = !periodDays || periodDays > 180 ? 12 : 6;
  s.months = months;
  for (var i = months - 1; i >= 0; i--) {
    var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    s.byMonth.push({ key: d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2), label: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()], count: 0, valueUsd: 0 });
  }
  summaries.forEach(function (sm) {
    var k = String(sm.createdAt || '').slice(0, 7);
    var m = s.byMonth.filter(function (x) { return x.key === k; })[0];
    if (m) { m.count++; m.valueUsd += sm.valueUsd || 0; }
  });
  s.topOpen = summaries.filter(function (sm) { return sm.status !== 'Won' && sm.status !== 'Lost' && sm.valueUsd; })
    .sort(function (a, b) { return b.valueUsd - a.valueUsd; }).slice(0, 5).map(mini);
  // follow-up: open deals with no update for staleDays+ (regardless of the period filter)
  s.stale = allRows.filter(function (sm) { return sm.status !== 'Won' && sm.status !== 'Lost' && daysSince(sm.updatedAt) >= staleDays; })
    .map(function (sm) { var x = mini(sm); x.days = daysSince(sm.updatedAt); x.stage = sm.stage || 'PROPOSAL'; return x; })
    .sort(function (a, b) { return b.days - a.days; });
  return s;
}

/** Copy of a deal as a new draft (new id, version 1, status Draft). */
function cloneDeal(deal, newId) {
  var c = JSON.parse(JSON.stringify(deal));
  c.dealId = newId;
  c.version = 1;
  c.status = DEAL_STATUS.DRAFT;
  c.client = c.client || {};
  delete c.docNos; delete c.pricingSnapshot; delete c.approvalNote; delete c.aiDraft;  // a clone gets new numbers and today's prices
  c.stage = 'PROPOSAL'; c.docs = { PROPOSAL: true }; delete c.proposalBaseline; delete c.dealType; delete c.topupOf; delete c.topup; delete c.clientCc; delete c.acceptance;
  return c;
}

/**
 * Security: fields the browser must not control. Price snapshot, document numbers, status, version and
 * client id always come from the stored deal (or are set fresh for a new deal).
 */
function protectDealFields(incoming, stored, existingStatus, freshSnapshot) {
  var d = JSON.parse(JSON.stringify(incoming || {}));
  var refresh = !!d.refreshPrices;
  delete d.refreshPrices;
  if (!stored) {
    d.dealId = null; d.version = 1; d.status = DEAL_STATUS.DRAFT; delete d.dealType; delete d.topupOf; delete d.clientCc; delete d.acceptance;
    delete d.docNos; d.pricingSnapshot = freshSnapshot; delete d.clientId; delete d.proposalBaseline;
    d.stage = 'CONTRACT'; d.docs = { ORDER_FORM: true };  // single stage (2026-11-22): every deal starts as an Order Form
    return d;
  }
  if (!stored.stage || stored.stage === 'PROPOSAL') {
    stored = migrateProposalDeal(stored);
    if (['Proposal generated', 'Sent', 'Generated'].indexOf(existingStatus) !== -1) existingStatus = DEAL_STATUS.DRAFT;  // its Order Form is still to be made
  }
  d.dealId = stored.dealId;
  d.docNos = stored.docNos;
  d.proposalBaseline = stored.proposalBaseline;
  d.clientId = stored.clientId;
  if (stored.dealType) d.dealType = stored.dealType; else delete d.dealType;
  d.acceptance = stored.acceptance;  // client acceptance records: server-owned
  d.clientCc = stored.clientCc;      // addresses the client added on the acceptance page
  if (stored.stage === 'MSA') {
    // Order Form accepted: commercials and party details are locked; only MSA fields can change
    var keepClient = JSON.parse(JSON.stringify(stored.client || {})), inc = d.client || {};
    ['signatoryName', 'signatoryTitle', 'signatoryEmail', 'noticeEmail'].forEach(function (k) { if (inc[k] !== undefined) keepClient[k] = inc[k]; });
    d.client = keepClient; d.commercial = stored.commercial; d.entityId = stored.entityId; d.topup = stored.topup;
  }
  if (stored.topupOf) d.topupOf = stored.topupOf; else delete d.topupOf;
  d.pricingSnapshot = refresh || !stored.pricingSnapshot ? freshSnapshot : stored.pricingSnapshot;
  d.stage = stored.stage;
  if (d.stage) {
    var docs = {};
    STAGE_DOCS[d.stage].forEach(function (t) { docs[t] = d.stage === 'CONTRACT' && t === 'ORDER_FORM' ? true : !!(d.docs || {})[t]; });
    if (d.stage === 'PROPOSAL') docs.PROPOSAL = true;
    d.docs = docs;
  }
  var revised = GENERATED_STATUSES.indexOf(existingStatus) !== -1;
  d.version = Number(stored.version || 1) + (revised ? 1 : 0);
  var draftStatus = d.stage === 'MSA' ? DEAL_STATUS.ORDER_FORM_ACCEPTED : DEAL_STATUS.DRAFT;
  d.status = revised || existingStatus === DEAL_STATUS.REJECTED ? draftStatus : (existingStatus || draftStatus);
  return d;
}

/** Google Sheets cells hold at most 50,000 characters. */
function assertCellSizes(rec) {
  ['input_json', 'quote_json', 'final_text_json'].forEach(function (k) {
    if (String(rec[k] || '').length > 49000) throw new Error('This deal is too large to save (' + k + '). Shorten the narrative or notes.');
  });
}

/**
 * Superadmin delete (test clean-up): what to remove for the given deals.
 * records = { Deals, Documents, Approvals, Clients } as read from the sheet (each row has _row).
 * Clients are removed only when no remaining deal uses them.
 * Returns { rows: { tab: [rowNumbers desc] }, fileIds: [...], dealIds: [...], clientIds: [...] }.
 */
function planDealDeletion(dealIds, records, clientIds) {
  var ids = {}; (dealIds || []).forEach(function (d) { ids[d] = true; });
  // Clients clean-up: every deal of the chosen clients goes too, and the client rows are removed even with no deals
  var forced = {}; (clientIds || []).forEach(function (c) { forced[c] = true; });
  (records.Deals || []).forEach(function (r) { if (r.client_id && forced[r.client_id]) ids[r.deal_id] = true; });
  var deals = (records.Deals || []).filter(function (r) { return ids[r.deal_id]; });
  var docs = (records.Documents || []).filter(function (r) { return ids[r.deal_id]; });
  var appr = (records.Approvals || []).filter(function (r) { return ids[r.deal_id]; });
  var gone = {}; deals.forEach(function (r) { if (r.client_id) gone[r.client_id] = true; });
  var stillUsed = {};
  (records.Deals || []).forEach(function (r) { if (!ids[r.deal_id] && r.client_id) stillUsed[r.client_id] = true; });
  var clients = (records.Clients || []).filter(function (c) { return forced[c.client_id] || (gone[c.client_id] && !stillUsed[c.client_id]); });
  var desc = function (list) { return list.map(function (r) { return r._row; }).sort(function (a, b) { return b - a; }); };
  var files = [];
  docs.forEach(function (d) { [d.doc_file_id, d.pdf_file_id].forEach(function (f) { if (f && files.indexOf(String(f)) === -1) files.push(String(f)); }); });
  return {
    dealIds: deals.map(function (r) { return r.deal_id; }),
    clientIds: clients.map(function (c) { return c.client_id; }),
    fileIds: files,
    rows: { Deals: desc(deals), Documents: desc(docs), Approvals: desc(appr), Clients: desc(clients) }
  };
}

/** Pricing input of a top-up deal: contracted terms from the parent (deal.topupOf, server-owned) + the rep's additions (deal.topup). */
function topupInput(deal) {
  var com = deal.commercial || {}, top = deal.topupOf || {}, t = deal.topup || {};
  return {
    market: com.market, currency: com.currency, termMonths: com.termMonths, package: top.package,
    contractedPricePerSite: top.contractedPricePerSite, baseSites: top.baseSites,
    addStores: t.addStores, addEcomSites: t.addEcomSites, licencePrice: t.licencePrice, addOns: t.addOns || [],
    specialInstall: (com.specialOneTime || {})[top.package] || t.specialInstall || {}, commsTiers: t.commsTiers || [], specialComms: com.specialComms || {},
    whatsapp: t.whatsapp || [], oneTimeItems: com.oneTimeItems || [], specialOptional: com.specialOptional || {}
  };
}

/** Top-up is offered on Won deals that are not themselves top-ups. */
function canTopUp(deal, status) {
  return status === DEAL_STATUS.WON && deal.dealType !== 'TOPUP' && (deal.stage === 'CONTRACT' || deal.stage === 'MSA');
}

/**
 * New top-up deal from a Won parent: same client, entity, market, currency and price snapshot; contracted package price
 * and slab locked; contract stage directly (Order Form only, under the parent's MSA). Own term (defaults 12 months).
 */
function makeTopUp(parent, parentQuote) {
  var com = parent.commercial || {}, pkg = com.orderPackage || (com.packages || [])[0];
  var op = ((parentQuote && parentQuote.packages) || []).filter(function (p) { return p.package === pkg; })[0] || {};
  var msaNo = (parent.msa && parent.msa.no) || (parent.docNos || {}).MSA || com.msaRef || '';
  return {
    dealType: 'TOPUP', stage: 'CONTRACT', status: DEAL_STATUS.CONTRACT_DRAFT, version: 1,
    client: JSON.parse(JSON.stringify(parent.client || {})), clientId: parent.clientId, entityId: parent.entityId,
    language: parent.language, referralPartnerId: parent.referralPartnerId || '', clientCc: (parent.clientCc || []).slice(),
    pricingSnapshot: parent.pricingSnapshot,
    topupOf: { dealId: parent.dealId, orderFormNo: (parent.docNos || {}).ORDER_FORM || '', msaNo: msaNo, package: pkg,
      contractedPricePerSite: op.finalPricePerSite || null, baseSites: Number(com.stores || 0) + Number(com.ecomSites || 0),
      baseStores: Number(com.stores || 0), baseEcomSites: Number(com.ecomSites || 0),
      existingAddOns: ((com.addOnsByPackage || {})[pkg] || com.addOns || []).slice() },
    topup: { addStores: 0, addEcomSites: 0, addOns: [], commsTiers: [], whatsapp: [] },
    commercial: { market: com.market, currency: com.currency, packages: [pkg], orderPackage: pkg, stores: 0, ecomSites: 0,
      termMonths: 12, billingCycle: com.billingCycle || 'Annual', paymentMethod: com.paymentMethod || 'Bank Transfer', autoRenew: com.autoRenew !== false,
      oneTimeItems: [] },
    docs: { ORDER_FORM: true }
  };
}

/**
 * Single stage (2026-11-22): the Proposal stage is gone. A deal still at the old PROPOSAL stage becomes an Order Form deal
 * with its data kept (packages, prices, cover title/tagline); the Order Form package defaults to the first quoted package.
 */
function migrateProposalDeal(deal) {
  var d = JSON.parse(JSON.stringify(deal || {}));
  if (d.stage && d.stage !== 'PROPOSAL') return d;
  d.stage = 'CONTRACT';
  d.docs = { ORDER_FORM: true };
  d.commercial = d.commercial || {};
  if (!d.commercial.orderPackage || (d.commercial.packages || []).indexOf(d.commercial.orderPackage) === -1) d.commercial.orderPackage = (d.commercial.packages || [])[0];
  if (!d.commercial.termMonths) d.commercial.termMonths = 12;
  if (['Proposal generated', 'Sent', 'Generated', 'Draft', undefined, ''].indexOf(d.status) !== -1) d.status = DEAL_STATUS.DRAFT;
  d.migratedFromProposal = true;
  return d;
}
