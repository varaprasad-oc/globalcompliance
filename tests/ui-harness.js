/* Browser test of src/ui/Index.html with google.script.run mocked by the real pure server logic (Node).
   Usage: node tests/ui-harness.js <screenshotDir>   (uses the pre-installed Playwright) */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), vm = require('vm');
const ctx = vm.createContext({ console });
['Util.js', 'SeedData.js', 'Pricing.js', 'DocData.js', 'DealLogic.js', 'AiLogic.js', 'GenLogic.js', 'AdminLogic.js', 'AcceptLogic.js'].forEach((f) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src/server', f), 'utf8'), ctx));
const M = ctx.masterFromSeed(ctx.SEED);
M.Templates = ['PROPOSAL', 'ORDER_FORM', 'MSA'].map((t) => ({ doc_type: t, language: 'EN', file_id: 'f-' + t, active: true })).concat([{ doc_type: 'MSA', language: 'AR', file_id: 'f-ar', active: true }]);
M.Users.find((u) => u.email === 'varaprasad@optculture.com').discount_limit = 5;
M.Users.push({ email: 'nihaar@optculture.com', name: 'Nihaar Akula', role: 'Rep', manager_email: 'varaprasad@optculture.com', region: 'MEA', phone: '+971 50 000 0000', active: true, title: 'SDR', discount_limit: 10 });
let USER = { ok: true, email: 'varaprasad@optculture.com', name: 'Varaprasad SN', role: 'Manager' };
const ownerOf = (d) => (d && d.dealId && store.deals[d.dealId] ? store.deals[d.dealId].created_by : USER.email);
const store = { deals: {}, clients: [], approvals: [], access: [] }; let seq = 0;
const api = {
  apiAccessRequestForm: () => ({ email: USER.email, managers: ctx.managerOptions(M.Users), regions: ['Global', 'MEA'], prefill: null, pending: null }),
  apiRequestAccess: (f) => { const row = Object.assign({}, f, { email: USER.email, active: true }); const e = ctx.userRowErrors(row, M.Users, { request: true }); if (e.length) throw new Error(e.join('; '));
    store.access.push({ requestId: 'AR-1', email: USER.email, name: f.name, role: f.role, managerEmail: f.manager_email, region: f.region, phone: f.phone, title: f.title, requestedAt: new Date().toISOString(), req: f }); return { ok: true }; },
  apiListAccessRequests: () => store.access.filter((a) => !a.decision),
  apiManagerOptions: () => ctx.managerOptions(M.Users),
  apiDecideDealApproval: (id, d, c) => { const a = store.approvals.find((x) => x.dealId === id && !x.decision); if (!a) throw new Error('nothing pending'); return api.apiDecideApproval(a.approvalId, d, c); },
  apiListClientsForCleanup: () => [{ clientId: 'C-0001', legalName: 'Test Client A', country: 'UAE', owner: 'nihaar@optculture.com', deals: 2, msaNo: '' }, { clientId: 'C-0002', legalName: 'Test Client B', country: 'Egypt', owner: 'varaprasad@optculture.com', deals: 0, msaNo: '' }],
  apiDeleteClients: (ids, t) => { if (t !== 'DELETE') throw new Error('no'); store.deletedClients = ids; return { clients: ids.length, deals: 2, files: 4, folders: 1, failedFiles: 0 }; },
  apiDecideAccessRequest: (id, d, edits) => { const a = store.access.find((x) => x.requestId === id); a.decision = d;
    if (d === 'Approved') { const row = ctx.userRowFromRequest({ email: a.email, name: a.name, role: a.role, manager_email: a.managerEmail, region: a.region, phone: a.phone, title: a.title }, edits);
      const e = ctx.userRowErrors(row, M.Users, {}); if (e.length) throw new Error(e.join('; ')); M.Users.push(row); }
    return { ok: true, message: a.name + (d === 'Approved' ? ' can now use the app' : ' rejected') }; },
  apiBootstrap: () => ({ user: Object.assign({}, USER, USER.ok ? { approvalLadder: ctx.approvalLadder(M.Users, USER.email) } : {}), lists: { features: ctx.featureMatrix(M, M.Packages.map((r) => r.package)), markets: M.Markets.map((r) => r.market), currencies: M.Currencies.map((r) => r.code), packages: M.Packages.map((r) => r.package), countries: M.Countries,
    addOns: M.PriceItems.filter((r) => r.category === 'ADDON').map((r) => ({ id: r.item_id, label: r.label, packages: r.packages })),
    oneTimeItems: M.PriceItems.filter((r) => r.category === 'ONE_TIME' && r.item_id !== 'STORE_INSTALL').map((r) => ({ id: r.item_id, label: r.label, unit: r.unit })) } }),
  apiFormLists: () => ({ partners: [{ id: 'P-1', name: 'Gulf Retail Advisors', country: 'UAE' }], staleDays: 60, aiEnabled: true, languages: ctx.availableLanguages(M), countries: M.Countries, entities: M.Entities.map((e) => ({ id: e.entity_id, name: e.legal_name, type: e.type, country: e.country })),
    commsTiers: M.CommsTiers.map((t) => ({ id: t.tier_id, messages: t.messages, label: t.label })), clients: store.clients }),
  apiEvaluateDeal: (d) => { const m = ctx.withSnapshot(M, d.refreshPrices ? null : d.pricingSnapshot); ctx.applyCountryDefaults(m, d); return { deal: d, evaluation: ctx.evaluateDeal(m, d, ownerOf(d)) }; },
  apiSaveDeal: (d) => { const ex = d.dealId ? store.deals[d.dealId] : null; d = ctx.protectDealFields(d, ex ? JSON.parse(ex.input_json) : null, ex ? ex.status : null, ctx.pricingSnapshot(M)); ctx.applyCountryDefaults(M, d); if (!d.dealId) d.dealId = 'D-TEST-' + (++seq);
    const ev = ctx.evaluateDeal(ctx.withSnapshot(M, d.pricingSnapshot), d, ex ? ex.created_by : USER.email); const rec = ctx.dealRecord(d, ev, ex ? ex.created_by : USER.email, new Date().toISOString(), ex); store.deals[d.dealId] = rec; return { deal: d, evaluation: ev, summary: ctx.dealSummary(rec) }; },
  apiListDeals: () => Object.values(store.deals).map(ctx.dealSummary),
  apiGetDeal: (id) => { const r = store.deals[id]; const d = JSON.parse(r.input_json); d.status = r.status; return { deal: d, evaluation: ctx.evaluateDeal(ctx.withSnapshot(M, d.pricingSnapshot), d, r.created_by), summary: ctx.dealSummary(r) }; },
  apiCloneDeal: (id) => { const c = ctx.cloneDeal(JSON.parse(store.deals[id].input_json), null); c.dealId = null; return api.apiSaveDeal(c); },
  apiPreviewQuote: (i) => ctx.buildQuote(M, i),
  apiDraftNarrative: (d, o) => { ctx.buildNarrativePrompt(M, d, o); return ctx.sanitizeNarrative(JSON.stringify({ executiveSummary: 'FRG is a leading franchisee.\n\nOne program for every brand. It costs USD 70.', journeys: ['Win-back: lapsed shoppers get bonus points.'], multiBrandIntro: 'Shared wallet.' }), M); },
  apiGenerateDocs: (id) => { const rec = store.deals[id]; const d = JSON.parse(rec.input_json); const ev = ctx.evaluateDeal(M, d, rec.created_by); const plan = ctx.planGeneration(d, ev, rec.approval_status);
    if (!plan.ok) throw new Error(plan.reason); const NUM = { PROPOSAL: 'OC-P-2026-0001', ORDER_FORM: 'OC-Q-2026-0001', MSA: 'OC-MSA-2026-0001' }; d.docNos = d.docNos || {}; plan.docTypes.forEach((t) => { d.docNos[t] = d.docNos[t] || NUM[t]; }); d.status = plan.status;
    const nr = ctx.dealRecord(d, ev, USER.email, new Date().toISOString(), rec); nr.status = plan.status;
    if (plan.mode === 'DRAFT' && rec.approval_status !== 'Pending') { nr.approval_status = 'Pending'; store.approvals.push({ approvalId: 'A-1', dealId: id, reasons: ev.approvalReasons }); }
    store.deals[id] = nr;
    return { mode: plan.mode, message: plan.reason, deal: d, results: plan.docTypes.map((t) => ({ type: t, label: t, docNo: d.docNos[t], docUrl: '', pdfUrl: plan.mode === 'FINAL' ? 'https://drive.google.com/y' : '', warnings: [] })) }; },
  apiDeleteDeals: (ids, txt) => { if (USER.role !== 'Superadmin' || txt !== 'DELETE') throw new Error('no'); ids.forEach((i) => delete store.deals[i]); return { deals: ids.length, clients: 0, files: 2, folders: 1, failedFiles: 0 }; },
  apiCreateTopUp: (id) => { const r = store.deals[id]; const parent = JSON.parse(r.input_json); if (!ctx.canTopUp(parent, r.status)) throw new Error('not Won');
    const deal = ctx.makeTopUp(parent, ctx.evaluateDeal(M, parent).quote); deal.dealId = 'D-TEST-9'; const ev = ctx.evaluateDeal(M, deal);
    const nr = ctx.dealRecord(deal, ev, USER.email, new Date().toISOString(), null); nr.status = deal.status; store.deals['D-TEST-9'] = nr; return { deal, evaluation: ev, summary: ctx.dealSummary(nr) }; },
  apiSendForAcceptance: (id, type, to) => { const r = store.deals[id]; const d = JSON.parse(r.input_json); if (!ctx.canSendForAcceptance(d, r.status, type)) throw new Error('not ready');
    d.acceptance = d.acceptance || {}; d.acceptance[type] = { sentAt: new Date().toISOString(), to, validUntil: '2026-12-21' }; d.status = type === 'MSA' ? 'MSA sent' : 'Order Form sent';
    r.input_json = JSON.stringify(d); r.status = d.status; store.sent = (store.sent || []).concat([[type, to]]); return { sentTo: to, validUntil: '2026-12-21', deal: d, summary: ctx.dealSummary(r) }; },
  apiRecordSignedCopy: (id, type, fn, b64, name, title) => { if (!/\.pdf$/i.test(fn)) throw new Error('Please upload a PDF file.'); const r = store.deals[id];
    const d = ctx.applyAcceptance(JSON.parse(r.input_json), type, { method: 'upload', name, title, at: new Date().toISOString(), signedFileId: 'signed-1' });
    r.input_json = JSON.stringify(d); r.status = d.status; return { status: d.status, stage: d.stage, deal: d, summary: ctx.dealSummary(r) }; },
  apiDealDocuments: () => [{ docNo: 'OC-P-2026-0001', type: 'PROPOSAL', label: 'Proposal', version: 1, status: 'Final', docUrl: '', pdfUrl: 'y', createdAt: '2026-11-15T09:30:00.000Z' }],
  apiConvertToContract: (id) => { const r = store.deals[id]; const st = JSON.parse(r.input_json); if (!ctx.canConvertToContract(st, r.status)) throw new Error('not allowed');
    const d = ctx.convertToContract(st, ctx.evaluateDeal(ctx.withSnapshot(M, st.pricingSnapshot), st).quote); const ev = ctx.evaluateDeal(ctx.withSnapshot(M, d.pricingSnapshot), d); const nr = ctx.dealRecord(d, ev, USER.email, new Date().toISOString(), r); nr.status = d.status; store.deals[id] = nr;
    return { deal: d, evaluation: ev, summary: ctx.dealSummary(nr) }; },
  apiListApprovals: () => store.approvals.filter((a) => !a.decision).map((a) => { const r = store.deals[a.dealId]; const q = JSON.parse(r.quote_json); const d = JSON.parse(r.input_json);
    return { approvalId: a.approvalId, dealId: a.dealId, version: 1, requestedAt: '2026-11-14', requestedBy: 'Varaprasad SN', reasons: a.reasons, note: d.approvalNote || '', client: d.client.legalName,
      country: d.client.country, currency: r.currency, summary: ctx.dealSummary(r), comms: [], documents: [{ label: 'Proposal', pdfUrl: 'https://drive.google.com/p', docUrl: '' }], what: 'Proposal', items: ctx.evaluateDeal(M, d).approvalItems,
      packages: q.packages.map((p) => ({ name: p.package, standard: p.standardPricePerSite, final: p.finalPricePerSite, list: p.listPricePerSite, specialDiscountPct: p.specialDiscountPct, effectiveDiscountPct: p.effectiveDiscountPct, firstYear: p.firstYearTotal })) }; }),
  apiDecideApproval: (aid, dec, comment) => { const a = store.approvals.find((x) => x.approvalId === aid); a.decision = dec; const r = store.deals[a.dealId]; r.approval_status = dec; r.status = dec === 'Approved' ? 'Approved' : 'Rejected';
    const gen = dec === 'Approved' ? api.apiGenerateDocs(a.dealId) : null; return { decision: dec, generation: gen }; },
  apiDashboard: () => { const rows = Object.values(store.deals).map(ctx.dealSummary); return { stats: ctx.dashboardStats(rows, [{ email: 'varaprasad@optculture.com', name: 'Varaprasad SN' }], new Date(), { periodDays: (arguments[0] || {}).periodDays, staleDays: 60, partners: [{ partner_id: 'P-1', name: 'Gulf Retail Advisors' }] }), deals: rows }; },
  apiAdminTabs: () => Object.keys(ctx.ADMIN_TABS),
  apiAdminGetTab: (tab) => ({ tab, headers: ctx.SEED[tab].headers, key: ctx.ADMIN_TABS[tab].key, rows: M[tab].map((r, i) => Object.assign({ _row: i + 2 }, r)) }),
  apiAdminSaveRow: (tab, rowNo, obj) => { const r = ctx.coerceAdminRow(tab, ctx.SEED[tab].headers, obj, tab === 'Users' ? { users: M.Users.filter((u, i) => i + 2 !== rowNo) } : null); if (!r.ok) throw new Error(r.errors.join('; '));
    if (rowNo) M[tab][rowNo - 2] = r.row; else M[tab].push(r.row); return { ok: true, changed: ['x'] }; },
  apiAdminCheckTemplate: () => ({ title: 'Doc', unknown: ['Typo'], ifBalanced: true, ok: false }),
  apiResyncSharing: () => 0,
  apiGoLiveCheck: () => { const f = ctx.goLiveFindings(M, {}); return { summary: { blockers: f.filter((x) => x.level === 'BLOCKER').length, warnings: f.filter((x) => x.level === 'WARN').length }, findings: f }; },
  apiSetDealStatus: (id, st) => { const r = store.deals[id]; if (!ctx.canSetStatus(r.status, st)) throw new Error('not allowed'); r.status = st; return ctx.dealSummary(r); }
};
(async () => {
  const out = process.argv[2] || '.';
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1300, height: 1000 } });
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.exposeFunction('__api', (fn, argsJson) => JSON.stringify(api[fn](...JSON.parse(argsJson))));
  await p.addInitScript(() => {
    const mk = () => { let s, f; const o = new Proxy({}, { get: (t, k) => k === 'withSuccessHandler' ? (x) => { s = x; return o; } : k === 'withFailureHandler' ? (x) => { f = x; return o; }
      : (...a) => { window.__api(k, JSON.stringify(a)).then((r) => s && s(JSON.parse(r))).catch((e) => f && f(e)); } }); return o; };
    window.google = { script: { get run() { return mk(); } } };
  });
  await p.goto('file://' + path.join(__dirname, '..', 'src/ui/Index.html'), { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#view-dash:not(.hidden)');
  const menu = async (id, sel) => { await p.click('[data-menu="' + id + '"]'); await p.waitForTimeout(150); await p.click('.menu:not(.hidden) ' + sel); };
  const check = (name, cond, info) => { console.log((cond ? '  ✓ ' : '  ✗ ') + name + (!cond && info ? '  ' + info : '')); if (!cond) process.exitCode = 1; };

  check('Real logo in header', (await p.getAttribute('header img', 'src')).startsWith('data:image/png;base64,'));
  await p.waitForTimeout(400);
  check('Dashboard is the home page for a rep/manager', (await p.textContent('#dash')).includes('Open pipeline') && (await p.textContent('#dash')).includes('Deal funnel'));
  await p.click('#navNew'); await p.waitForTimeout(300);
  // ---------- Single stage: Order Form ----------
  check('New deal opens as an Order Form (Stage 1 of 2)', (await p.textContent('#stageBanner')).includes('Stage 1 of 2 – Order Form'));
  check('Contract fields visible from the start', (await p.isVisible('[data-f="client.address"]')) && (await p.isVisible('[data-f="client.billingContact.email"]')));
  await p.fill('[data-f="client.legalName"]', 'Fashion Retail Group S.A.E.');
  await p.fill('[data-f="client.shortName"]', 'FRG');
  await p.fill('[data-f="client.website"]', 'frg.store');
  await p.selectOption('#country', 'Egypt');
  check('Currency is locked (fixed by country)', await p.isDisabled('#currency'));
  check('Country sets market/currency/partner', (await p.inputValue('#market')) === 'Emerging' && (await p.inputValue('#currency')) === 'USD' && (await p.inputValue('#entity')) === 'P-EG-CONGINEER');
  check('Referral partner dropdown lists partners (internal)', (await p.textContent('#partner')).includes('Gulf Retail Advisors'));
  await p.selectOption('#partner', 'P-1');
  await p.waitForTimeout(900);
  check('No pricing in summary before stores/packages', (await p.textContent('#side')).includes('Pricing appears once'));
  await p.click('#btnNext');
  await p.fill('[data-f="commercial.stores"]', '46'); await p.fill('[data-f="commercial.ecomSites"]', '1');
  await p.check('input[data-arr="commercial.packages"][value="Loyalty"]');
  await p.check('input[data-arr="commercial.packages"][value="Advanced"]');
  check('Special price boxes only for ticked packages', (await p.isVisible('[data-pkgbox="Loyalty"]')) && (await p.isVisible('[data-pkgbox="Advanced"]')) && !(await p.isVisible('[data-pkgbox="Engagement"]')));
  check('Engagement add-on column locked', await p.isDisabled('#matrix input[data-addon="MANAGED_SERVICES"][data-pkg="Engagement"]'));
  check('Included features are fixed ticks', (await p.$$eval('#matrix input[disabled][checked]', (x) => x.length)) > 20);
  check('Select all locked for unselected package', await p.isDisabled('#matrix input[data-addon-all="Engagement"]'));
  await p.click('#matrix input[data-addon-all="Advanced"]'); await p.waitForTimeout(200);
  check('Select all ticks every Advanced add-on', await p.$$eval('#matrix input[data-addon][data-pkg="Advanced"]', (b) => b.every((x) => x.checked)));
  check('Select all leaves Loyalty untouched', await p.$$eval('#matrix input[data-addon][data-pkg="Loyalty"]', (b) => b.every((x) => !x.checked)));
  await p.click('#matrix input[data-addon-all="Advanced"]'); await p.waitForTimeout(200);
  check('Select all again clears Advanced add-ons', await p.$$eval('#matrix input[data-addon][data-pkg="Advanced"]', (b) => b.every((x) => !x.checked)));
  await p.click('#otAll'); await p.waitForTimeout(200);
  check('One-time Select all ticks all services', await p.$$eval('input[data-ot]', (b) => b.every((x) => x.checked)));
  await p.click('#otAll'); await p.waitForTimeout(200);
  check('One-time Select all clears', await p.$$eval('input[data-ot]', (b) => b.every((x) => !x.checked)));
  await p.fill('input[data-map="commercial.specialPrices"][data-key="Loyalty"]', '70');
  await p.waitForTimeout(1000);
  check('Step 2 order: pricing basis → one-time fees → optional services → packages → subscription price → messaging', await p.evaluate(() => {
    const ids = ['market', 'otSpecials', 'onetime', 'pkgs', 'matrix', 'specials', 'comms'].map((i) => document.getElementById(i));
    return ids.every((el, k) => k === 0 || (ids[k - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
  }));
  check('Subscription price table shows standard USD 75 and Needs approval for 70', (await p.textContent('[data-sp-std="Loyalty"]')).includes('USD 75') && (await p.textContent('[data-sp-badge="Loyalty"]')).includes('Needs approval: Amith'));
  await p.fill('input[data-map="commercial.specialPrices"][data-key="Loyalty"]', '73'); await p.waitForTimeout(900);
  check('Within the manager\'s own 5% limit (73 vs 75 = 2.7%): "Within your limit", no approval', (await p.textContent('[data-sp-badge="Loyalty"]')).includes('Within your limit') && (await p.textContent('#side')).includes('Within your discount limit'));
  await p.fill('input[data-map="commercial.specialPrices"][data-key="Loyalty"]', '70'); await p.waitForTimeout(900);
  await (await p.$('#view-deal .step[data-step="2"]')).screenshot({ path: path.join(out, 'step2.png') });
  await p.check('#matrix input[data-addon="GIFT_CARDS"][data-pkg="Loyalty"]');
  await p.waitForTimeout(900);
  check('Live summary shows approval badge', (await p.textContent('#side')).includes('Needs Amith'));
  check('One-time table shows standard prices', (await p.textContent('#otSpecials')).includes('Standard: USD'));
  await p.fill('[data-ots-pkg="Loyalty"][data-ots-id="SETUP"]', '500'); await p.waitForTimeout(900);
  check('One-time special below standard shows Needs approval', (await p.textContent('[data-ots-badge="Loyalty|SETUP"]')).includes('Needs approval'));
  await (await p.$('#otSpecials')).screenshot({ path: path.join(out, 'onetime-specials.png') });
  await p.fill('[data-ots-pkg="Loyalty"][data-ots-id="SETUP"]', ''); await p.waitForTimeout(900);
  check('Clearing the special removes the badge', (await p.textContent('[data-ots-badge="Loyalty|SETUP"]')) === '');
  check('Order Form terms are in step 3, not step 2', !(await p.isVisible('#orderPackage')));
  check('Summary shows totals while comparing packages', (await p.textContent('#side')).includes('First year'));
  check('Hours box shown for hourly optional services', await p.isVisible('[data-otqty="CUSTOM_INT_HOUR"]'));
  await p.click('#btnNext');
  check('Step 3 = Order Form terms with cover page fields (no proposal narrative)', (await p.textContent('#steps div[data-step="3"]')).includes('Order Form terms') && (await p.isVisible('[data-f="proposal.title"]')) && (await p.isVisible('#orderPackage')) && !(await p.isVisible('[data-f="narrative.executiveSummary"]')));
  await p.fill('[data-f="proposal.title"]', 'Unified Omnichannel Loyalty Platform'); await p.selectOption('#orderPackage', 'Loyalty');
  await p.click('#btnNext'); await p.waitForTimeout(700);
  const review = await p.textContent('#review');
  check('Review shows special price USD 70 and approval reason', review.includes('USD 70') && review.includes('approval required'));
  const gb = await p.textContent('#genBlockers');
  await (await p.$('#view-deal .step[data-step="4"]')).screenshot({ path: path.join(out, 'blockers.png') });
  check('Disabled Generate explains what is missing for the Order Form', (await p.isDisabled('#btnGenerate')) && gb.includes('Registered address') && gb.includes('Billing contact email') && !gb.includes('signatory'));
  await p.click('#genBlockers a[data-fix]'); await p.waitForTimeout(400);
  check('Fix → jumps to step 1 and outlines missing fields', (await p.isVisible('[data-f="client.address"]')) && (await p.getAttribute('[data-f="client.address"]', 'class')).includes('missing'));
  await p.fill('[data-f="client.address"]', 'Cairo, Egypt');
  await p.fill('[data-f="client.businessContact.email"]', 'buyer@frg.example');
  await p.fill('[data-f="client.billingContact.email"]', 'finance@frg.example');
  await p.click('#steps div[data-step="4"]'); await p.waitForTimeout(800);
  check('Ready to generate once contract details are in', (await p.textContent('#review')).includes('All selected documents have the information'));
  check('Generate button says "Generate Order Form"', (await p.textContent('#btnGenerate')).trim() === 'Generate Order Form' && !(await p.isDisabled('#btnGenerate')));
  await p.click('#btnSave'); await p.waitForTimeout(400);
  check('Saved: title shows deal id', (await p.textContent('#dealTitle')).includes('D-TEST-1'));
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(300);
  check('My Deals lists the deal in Order Form stage', (await p.textContent('#dealList')).includes('Order Form stage'));
  await menu('D-TEST-1', '[data-clone="D-TEST-1"]'); await p.waitForTimeout(400);
  check('Clone opens a new draft', (await p.textContent('#dealTitle')).includes('D-TEST-2'));
  store.deals['D-TEST-2'].updated_at = new Date(Date.now() - 75 * 86400000).toISOString(); store.deals['D-TEST-2'].created_at = store.deals['D-TEST-2'].updated_at;
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(300);
  check('Stale deal highlighted with days idle', (await p.textContent('#dealList')).includes('No update 75 days'));
  check('Newest activity first', (await p.$$eval('#dealList a.dealname', (a) => a.map((x) => x.textContent)))[0] === 'Fashion Retail Group S.A.E.' && (await p.textContent('#dealList')).indexOf('D-TEST-1') < (await p.textContent('#dealList')).indexOf('D-TEST-2'));
  await p.selectOption('#fRange', '30'); await p.waitForTimeout(200);
  check('Date range hides the 75-day-old deal', !(await p.textContent('#dealList')).includes('D-TEST-2'));
  await p.selectOption('#fRange', ''); await p.check('#fStale'); await p.waitForTimeout(200);
  check('Needs follow-up filter shows only the stale deal', (await p.textContent('#dealList')).includes('D-TEST-2') && !(await p.textContent('#dealList')).includes('D-TEST-1 '));
  await p.uncheck('#fStale');
  await p.click('[data-open="D-TEST-1"]'); await p.waitForTimeout(500);
  check('Open restores special price', (await p.inputValue('input[data-map="commercial.specialPrices"][data-key="Loyalty"]')) === '70');
  await p.click('#btnGenerate'); await p.waitForTimeout(800);
  check('Processing overlay ends with a success dialog and Back to My Deals', (await p.isVisible('#busy')) && (await p.textContent('#busyBox')).includes('Back to My Deals'));
  await p.click('#busyStay'); await p.waitForTimeout(200);
  const gr = await p.textContent('#genResult');
  check('Order Form draft (no Proposal any more)', gr.includes('OC-Q-2026-0001') && !gr.includes('OC-P-2026'));
  check('Status Pending approval', (await p.textContent('#dealStatus')).includes('Pending approval'));
  await p.screenshot({ path: path.join(out, 'stage1-review.png'), fullPage: true });

  // ---------- someone not set up yet requests access ----------
  const keepUser = USER;
  USER = { ok: false, email: 'newbie@optculture.com', canRequest: true, reason: 'Your account is not set up yet. Request access below – Amith (superadmin) will be emailed.' };
  await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('#accessSend'); await p.waitForTimeout(200);
  check('Not-set-up user sees the Request access form with their email locked', (await p.isDisabled('[data-u=email]')) && (await p.inputValue('[data-u=email]')) === 'newbie@optculture.com');
  check('Request form offers only Rep or Manager', JSON.stringify(await p.$$eval('[data-u=role] option', (o) => o.map((x) => x.value))) === JSON.stringify(['', 'Rep', 'Manager']));
  const mgrList = await p.$$eval('[data-u=manager_email] option', (o) => o.map((x) => x.value).filter(String));
  check('Reporting-manager dropdown lists only active Managers/Superadmin', mgrList.length === 2 && mgrList.includes('amith@optculture.com') && mgrList.includes('varaprasad@optculture.com'), mgrList);
  await p.selectOption('[data-u=role]', 'Rep'); await p.fill('[data-u=name]', 'New Bie'); await p.fill('[data-u=region]', 'MEA'); await p.fill('[data-u=phone]', '+971 50 111 2222');
  await p.click('#accessSend'); await p.waitForTimeout(200);
  check('Rep without a reporting manager is stopped', (await p.textContent('#toast')).includes('reporting manager') && store.access.length === 0);
  await p.selectOption('[data-u=manager_email]', 'varaprasad@optculture.com');
  await p.screenshot({ path: path.join(out, 'request-access.png'), fullPage: true });
  await p.click('#accessSend'); await p.waitForTimeout(300);
  check('Request sent: confirmation shown', (await p.textContent('#accessBox')).includes('Request sent') && store.access.length === 1 && store.access[0].managerEmail === 'varaprasad@optculture.com');
  USER = keepUser;

  // ---------- Amith approves the proposal pricing ----------
  USER = { ok: true, email: 'amith@optculture.com', name: 'Amith Lulla', role: 'Superadmin' };
  await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('#view-dash:not(.hidden)'); await p.waitForTimeout(600);
  check('Superadmin dashboard shows the pending approval as an action', (await p.textContent('#dash')).includes('Waiting for Amith'));
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(400);
  await p.click('[data-open="D-TEST-1"]'); await p.waitForTimeout(700);
  check('Amith sees "Approve now" on a pending deal (no need to go to Approvals)', await p.isVisible('#btnApproveNow'));
  await p.click('nav a[data-view="dash"]'); await p.waitForTimeout(600);
  check('Dashboard: Exceptions vs live panel with approval levels', (await p.textContent('#dash')).includes('Exceptions vs live') && (await p.textContent('#dash')).includes('Waiting – Amith'));
  check('Approvals menu counts the deal and the access request', (await p.textContent('#apprCount')).trim() === '2');
  await p.click('nav a[data-view="appr"]'); await p.waitForTimeout(500);
  check('Access request card shows the person, role and manager', (await p.textContent('#accessReq')).includes('New Bie') && (await p.inputValue('[data-ar-mgr]')) === 'varaprasad@optculture.com');
  await (await p.$('#accessCard')).screenshot({ path: path.join(out, 'access-request-card.png') });
  await p.click('[data-ar-do="Approved"]'); await p.waitForTimeout(400);
  check('Approving adds the user (active, reporting to Varaprasad) and clears the card', M.Users.some((u) => u.email === 'newbie@optculture.com' && u.active === true && u.manager_email === 'varaprasad@optculture.com') && await p.isHidden('#accessCard'));
  check('Varaprasad now sees the new rep\'s deals (whole team)', ctx.canAccessDeal({ ok: true, email: 'varaprasad@optculture.com', role: 'Manager' }, 'newbie@optculture.com', M.Users));
  check('Approvals count back to 1', (await p.textContent('#apprCount')).trim() === '1');
  const ap = await p.textContent('#appr');
  check('Approval card leads with "Needs your approval": item, standard USD 75, proposed USD 70, -6.7%', ap.includes('Needs your approval') && (await p.textContent('.appr-items')).includes('Loyalty plan – licence') && (await p.textContent('.appr-items')).includes('USD 75') && (await p.textContent('.appr-items')).includes('-6.7%'));
  check('Full pricing is collapsed; draft PDF link (no Doc link)', !(await p.isVisible('#appr .appr-card details table')) && ap.includes('Draft PDF'));
  await (await p.$('#appr .appr-card')).screenshot({ path: path.join(out, 'approval-card.png') });
  await p.click('[data-decide="Approved"]'); await p.waitForTimeout(700);
  check('Approve shows the processing/success dialog', (await p.textContent('#busyBox')).includes('final documents created'));
  await p.click('#busyStay'); await p.waitForTimeout(200);
  check('Order Form now final: status Order Form generated', store.deals['D-TEST-1'].status === 'Order Form generated');

  // ---------- back to the deal: Order Form terms, regenerate final ----------
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(400);
  await p.click('[data-menu="D-TEST-1"]'); await p.waitForTimeout(150);
  check('Menu has no Convert (single stage)', !(await p.$('.menu:not(.hidden) [data-convert="D-TEST-1"]')));
  await p.screenshot({ path: path.join(out, 'menu.png') });
  await p.click('body');
  await p.click('[data-open="D-TEST-1"]'); await p.waitForTimeout(700);
  await p.click('#steps div[data-step="3"]'); await p.waitForTimeout(800);
  check('Step 3: Order Form terms, cover fields, pack text, no MSA box yet', (await p.isVisible('#orderPackage')) && (await p.textContent('#contractPack')).includes('plan inclusions') && (await p.textContent('#contractPack')).includes('online Terms of Service') && !(await p.isVisible('#msaExceptions')) && (await p.isVisible('[data-f="proposal.title"]')));
  await p.fill('[data-f="commercial.msaRef"]', 'MSA-OLD-9'); await p.waitForTimeout(1000);
  check('Existing MSA reference → Order Form under that MSA; acceptance = Won', (await p.textContent('#contractPack')).includes('MSA-OLD-9') && (await p.textContent('#contractPack')).includes('deal is Won'));
  await p.fill('[data-f="commercial.msaRef"]', ''); await p.waitForTimeout(1000);
  check('Order Form package list follows packages', (await p.$$eval('#orderPackage option', (o) => o.map((x) => x.value))).join() === 'Loyalty,Advanced');
  await p.click('#steps div[data-step="4"]'); await p.waitForTimeout(700);
  check('Approved pricing shown as approved; hint says final', (await p.textContent('#review')).includes('Special pricing / terms – approved') && (await p.textContent('#genHint')).includes('final'));
  check('Stage 2 summary shows totals', (await p.textContent('#side')).includes('First year'));
  check('Stage 2 summary lists one-time lines separately', (await p.textContent('#side')).includes('Set-up and Training') && (await p.textContent('#side')).includes('Installation per store (× 46)') && (await p.textContent('#side')).includes('Installation per e-commerce site'));
  check('Generate button says Generate Order Form', (await p.textContent('#btnGenerate')).trim() === 'Generate Order Form' && !(await p.isDisabled('#btnGenerate')));
  await p.click('#btnGenerate'); await p.waitForTimeout(800);
  await p.evaluate(() => { busyStart('Generating your documents…', ['Saving the deal', 'Creating the Order Form (cover page, prices, plan inclusions)', 'Filling prices and payment terms', 'Converting to PDF', 'Saving to Drive, sharing and emailing the links']); });
  await p.waitForTimeout(6500); await p.screenshot({ path: path.join(out, 'processing.png') });
  check('Processing overlay shows spinner and step list', (await p.isVisible('.spinner')) && (await p.textContent('#busyBox')).includes('Creating the Order Form'));
  await p.evaluate(() => busyClose());
  await p.click('#btnGenerate'); await p.waitForTimeout(800);
  check('Contract success dialog lists the documents', (await p.textContent('#busyBox')).includes('Documents created'));
  await p.screenshot({ path: path.join(out, 'success-dialog.png') });
  await p.click('#busyBack'); await p.waitForTimeout(400);
  check('Back to My Deals returns to the list', await p.isVisible('#view-list') && !(await p.isVisible('#busy')));
  await p.click('[data-open="D-TEST-1"]'); await p.waitForTimeout(700);
  check('Generated documents: PDF link only, no Google Doc link', (await p.textContent('#docList')).includes('PDF') && !(await p.textContent('#docList')).includes('Doc ·') && !(await p.$('#docList a[href*="docs.google.com"]')));
  check('Generated documents table has a Date column', (await p.textContent('#docList')).includes('Date') && (await p.textContent('#docList')).includes('15 Nov 2026'));
  check('Order Form only (no MSA yet), status Order Form generated', store.deals['D-TEST-1'].status === 'Order Form generated' && !(JSON.parse(store.deals['D-TEST-1'].input_json).docNos || {}).MSA);
  // ---------- send to client, client accepts ----------
  check('Acceptance panel: not sent yet, Send to client button', (await p.textContent('#acceptBox')).includes('Not sent yet') && await p.isVisible('#btnSendClient'));
  p.once('dialog', (dlg) => dlg.accept('ceo@frg.example'));
  await p.click('#btnSendClient'); await p.waitForTimeout(700);
  check('Send to client: status Order Form sent, panel waiting for client', store.deals['D-TEST-1'].status === 'Order Form sent' && store.sent.slice(-1)[0][1] === 'ceo@frg.example' && (await p.textContent('#busyBox')).includes('Sent to ceo@frg.example'));
  await p.click('#busyStay'); await p.waitForTimeout(300);
  check('Panel shows Waiting for client and Resend link', (await p.textContent('#acceptBox')).includes('Waiting for client') && (await p.textContent('#btnSendClient')).includes('Resend'));
  (function clientAccepts() { const r = store.deals['D-TEST-1']; const d = ctx.applyAcceptance(JSON.parse(r.input_json), 'ORDER_FORM', { method: 'online', name: 'Ahmed Hassan', title: 'CEO', email: 'ceo@frg.example', at: new Date().toISOString() }); r.input_json = JSON.stringify(d); r.status = d.status; })();
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(400);
  check('My Deals: MSA stage after the client accepted the Order Form', (await p.textContent('#dealList')).includes('MSA stage') && (await p.textContent('#dealList')).includes('Order Form accepted'));
  await p.click('[data-open="D-TEST-1"]'); await p.waitForTimeout(700);
  check('Stage 3 banner; commercials locked; signatory still editable', (await p.textContent('#stageBanner')).includes('Stage 2 of 2') && await p.isDisabled('[data-f="commercial.stores"]') && await p.isDisabled('[data-f="client.legalName"]') && !(await p.isDisabled('[data-f="client.signatoryName"]')));
  await p.click('#steps div[data-step="1"]');
  await p.fill('[data-f="client.signatoryName"]', 'Ahmed Hassan'); await p.fill('[data-f="client.signatoryTitle"]', 'CEO'); await p.fill('[data-f="client.signatoryEmail"]', 'ceo@frg.example');
  await p.click('#steps div[data-step="3"]'); await p.waitForTimeout(700);
  check('MSA box visible with Order Form reference', await p.isVisible('#msaExceptions') && (await p.textContent('#msaPack')).includes('OC-Q-2026-0001') && (await p.textContent('#msaPack')).includes('accepted online by Ahmed Hassan'));
  const longExc = 'Clause 3 (Term and Termination): ' + 'the cure period shall be forty-five (45) days instead of thirty (30) days and notices must be sent to legal@frg.example and cc to procurement-department-head@frg.example; '.repeat(6) + 'https://frg.example/very/long/unbroken/reference/' + 'x'.repeat(160);
  await p.fill('#msaExceptions', longExc); await p.click('#steps div[data-step="4"]'); await p.waitForTimeout(900);
  const ovf = await p.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    wide: [...document.querySelectorAll('#view-deal *')].filter((e) => e.offsetParent && e.getBoundingClientRect().right > document.documentElement.clientWidth + 2).map((e) => e.tagName + '#' + e.id + '.' + e.className).slice(0, 8) }));
  check('Long MSA exception text wraps – nothing runs off the screen', ovf.page <= 0 && ovf.wide.length === 0, JSON.stringify(ovf));
  await p.screenshot({ path: path.join(out, 'long-exception.png'), fullPage: true });
  check('MSA exception needs approval (prices not re-approved): drafts', (await p.textContent('#review')).includes('Needs Amith') && !(await p.textContent('#genHint')).includes('final') && !(await p.textContent('#review')).includes('Loyalty: special price'));
  await p.click('#steps div[data-step="3"]'); await p.fill('#msaExceptions', ''); await p.click('#steps div[data-step="4"]'); await p.waitForTimeout(900);
  check('No exception: MSA final without approval; button Generate MSA', (await p.textContent('#genHint')).includes('final') && (await p.textContent('#btnGenerate')).trim() === 'Generate MSA');
  await p.click('#btnGenerate'); await p.waitForTimeout(900); await p.click('#busyStay'); await p.waitForTimeout(400);
  check('MSA generated with its number', store.deals['D-TEST-1'].status === 'MSA generated' && JSON.parse(store.deals['D-TEST-1'].input_json).docNos.MSA === 'OC-MSA-2026-0001');
  p.on('dialog', (dlg) => dlg.accept(dlg.message().includes('designation') ? 'CEO' : 'Ahmed Hassan'));
  await p.setInputFiles('#signedFile', { name: 'msa-signed.pdf', mimeType: 'application/pdf', buffer: require('fs').readFileSync(path.join(__dirname, 'fixtures-files', 'sample.pdf')) });
  await p.waitForTimeout(900);
  check('Rep records the signed MSA → deal Won', store.deals['D-TEST-1'].status === 'Won' && (await p.textContent('#busyBox')).includes('deal Won'));
  p.removeAllListeners('dialog');
  await p.click('#busyStay'); await p.waitForTimeout(200);

  // ---------- pipeline, dashboard, admin ----------
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(400);
  await p.click('[data-menu="D-TEST-1"]'); await p.waitForTimeout(150);
  check('Won deal: no Mark Sent; Lost available', !(await p.$('.menu:not(.hidden) [data-status="Sent"]')) && !!(await p.$('.menu:not(.hidden) [data-status="Lost"]')));
  await p.click('body');
  await p.fill('#fText', 'nomatch'); await p.waitForTimeout(100);
  check('Search filter works', (await p.textContent('#dealList')).includes('match the filter'));
  await p.fill('#fText', '');
  await p.click('nav a[data-view="dash"]'); await p.waitForTimeout(500);
  check('Superadmin dashboard shows Partner performance', (await p.textContent('#dash')).includes('Partner performance') && (await p.textContent('#dash')).includes('Gulf Retail Advisors'));
  check('Dashboard shows Needs follow-up card with the idle deal', (await p.textContent('#dash')).includes('Needs follow-up') && (await p.textContent('#dash')).includes('75 days'));
  check('Dashboard shows tiles and breakdowns', (await p.textContent('#dash')).includes('Open pipeline') && (await p.textContent('#dash')).includes('Top open deals'));
  await p.screenshot({ path: path.join(out, 'dashboard.png'), fullPage: true });
  await p.click('nav a[data-view="admin"]'); await p.waitForTimeout(500);
  await p.selectOption('#admTab', 'Packages'); await p.waitForTimeout(400);
  await p.click('[data-adm="1"]'); await p.waitForTimeout(200);
  await p.fill('[data-adm-f="price_per_site_month"]', 'abc'); await p.click('#admSave'); await p.waitForTimeout(300);
  check('Admin validation rejects a non-number price', (await p.textContent('#toast')).includes('must be a number'));
  await p.fill('[data-adm-f="price_per_site_month"]', '130'); await p.click('#admSave'); await p.waitForTimeout(400);
  check('New deals use the new price', ctx.buildQuote(M, { market: 'Developed', currency: 'USD', stores: 1, ecomSites: 0, packages: ['Loyalty'] }).packages[0].standardPricePerSite === 130);
  await p.selectOption('#admTab', 'Users'); await p.waitForTimeout(400);
  await p.click('#admAdd'); await p.waitForTimeout(200);
  check('Admin Add user: proper form, Active ticked by default', (await p.isChecked('[data-u=active]')) && (await p.textContent('#admEdit')).includes('Reporting manager') && (await p.textContent('#admEdit')).includes('Add employee'));
  await p.fill('[data-u=email]', 'second.rep@optculture.com'); await p.fill('[data-u=name]', 'Second Rep'); await p.selectOption('[data-u=role]', 'Rep');
  await p.fill('[data-u=region]', 'MEA'); await p.click('#admSave'); await p.waitForTimeout(200);
  check('Admin Add user: missing phone and manager are flagged', (await p.textContent('#toast')).includes('phone') && (await p.textContent('#toast')).includes('reporting manager'));
  await p.fill('[data-u=phone]', '+971 50 333 4444'); await p.selectOption('[data-u=manager_email]', 'newbie@optculture.com').catch(() => {});
  check('A Rep is not offered as a manager', !(await p.$$eval('[data-u=manager_email] option', (o) => o.map((x) => x.value))).includes('newbie@optculture.com'));
  await p.selectOption('[data-u=role]', 'Superadmin');
  check('Superadmin hides the manager field', await p.isHidden('[data-u-mgr]'));
  await p.selectOption('[data-u=role]', 'Rep'); await p.selectOption('[data-u=manager_email]', 'varaprasad@optculture.com');
  await p.screenshot({ path: path.join(out, 'admin-add-user.png'), fullPage: true });
  await p.click('#admSave'); await p.waitForTimeout(400);
  check('Admin Add user saved with manager and active', M.Users.some((u) => u.email === 'second.rep@optculture.com' && u.manager_email === 'varaprasad@optculture.com' && u.active === true), (await p.textContent('#toast')));
  await p.selectOption('#admTab', 'EmailTemplates'); await p.waitForTimeout(400);
  await p.click('[data-adm="3"]'); await p.waitForTimeout(200);
  check('Admin: email templates editable (multi-line body, placeholder help)', (await p.$eval('[data-adm-f="body"]', (e) => e.tagName)) === 'TEXTAREA' && (await p.textContent('#admEdit')).includes('Placeholders'));
  await p.fill('[data-adm-f="body"]', 'Dear {ClientContact}, see {Linkk}'); await p.click('#admSave'); await p.waitForTimeout(300);
  const tt = await p.textContent('#toast');
  check('Admin: unknown placeholder in a template is refused', tt.includes('Unknown placeholder') && tt.includes('{Linkk}'), tt);
  await p.click('#admCancel');
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(400);
  await p.click('[data-open="D-TEST-1"]'); await p.waitForTimeout(600);
  check('Saved deal keeps frozen price (USD 75 standard)', (await p.textContent('#review')).includes('USD 75'));
  await p.click('#steps div[data-step="2"]'); check('Price-freeze notice shown on step 2', (await p.isVisible('#priceFreeze')));
  await p.click('#steps div[data-step="3"]'); await p.selectOption('#language', 'AR'); await p.waitForTimeout(200);
  const lh = await p.textContent('#langHint');
  check('Language hint: Arabic MSA available at the MSA stage', lh.includes('In Arabic: MSA'));
  await p.click('nav a[data-view="admin"]'); await p.waitForTimeout(300);
  await p.fill('#tplUrl', 'https://docs.google.com/document/d/abc/edit'); await p.click('#tplCheck'); await p.waitForTimeout(300);
  check('Template check reports unknown tags', (await p.textContent('#tplResult')).includes('Typo'));
  await p.click('#btnGoLive'); await p.waitForTimeout(300);
  check('Go-live check lists blockers', (await p.textContent('#goLive')).includes('blocker'));
  await p.click('nav a[data-view="calc"]'); await p.waitForTimeout(300);
  await p.uncheck('[data-cpkg="Engagement"]');
  check('Calculator: add-ons locked for unticked package', await p.isDisabled('[data-caddon="MANAGED_SERVICES"][data-cpk="Engagement"]'));
  await p.check('[data-caddon="GIFT_CARDS"][data-cpk="Loyalty"]'); await p.check('[data-cot="MIGRATION_100K"]');
  await p.click('#calcBtn'); await p.waitForTimeout(500);
  const cr = await p.textContent('#calcResult');
  check('Calculator lists one-time lines separately', cr.includes('Set-up and Training') && cr.includes('Installation per store') && cr.includes('Data migration'));
  check('Calculator shows add-ons, optional services and first-year total', cr.includes('Add-ons / year') && cr.includes('Optional services') && cr.includes('First-year total') && !cr.includes('Engagement'));
  await p.screenshot({ path: path.join(out, 'calculator.png'), fullPage: true });
  // ---------- Top-up of a Won deal ----------
  store.deals['D-TEST-1'].status = 'Won';
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(400);
  await p.click('[data-menu="D-TEST-1"]');
  check('Won deal menu offers Top-up', await p.isVisible('.menu:not(.hidden) [data-topup="D-TEST-1"]'));
  await p.click('.menu:not(.hidden) [data-topup="D-TEST-1"]'); await p.waitForTimeout(800);
  const tb = await p.textContent('#topupBox');
  check('Top-up box shows parent, Order Form, MSA and contracted price; normal package sections hidden', tb.includes('D-TEST-1') && tb.includes('OC-Q-2026-0001') && tb.includes('OC-MSA-2026-0001') && tb.includes('USD 70') && !(await p.isVisible('#pkgs')) && !(await p.isVisible('#matrix')));
  await p.fill('[data-f="topup.addStores"]', '3');
  await p.click('#waAdd'); await p.selectOption('#waTable tr.wa-row [data-wa="type"]', 'Promotional');
  await p.fill('#waTable tr.wa-row [data-wa="credits"]', '10000'); await p.fill('#waTable tr.wa-row [data-wa="price"]', '0.05'); await p.waitForTimeout(1100);
  const ts = await p.textContent('#side');
  check('Top-up summary: +3 site licences at contracted price, WhatsApp credits USD 500, approval needed', ts.includes('Licences +3 sites') && ts.includes('USD 210') && ts.includes('WhatsApp Promotional credits') && ts.includes('USD 500') && ts.includes('Needs Amith'));
  await p.screenshot({ path: path.join(out, 'topup.png'), fullPage: true });
  check('WhatsApp row shows the amount', (await p.textContent('#waTable tr.wa-row [data-wa="amount"]')).includes('USD 500'));
  await p.click('#steps div[data-step="3"]'); await p.waitForTimeout(300);
  check('Top-up step 3: Order Form only, no MSA box', (await p.textContent('#contractPack')).includes('Top-up Order Form') && !(await p.isVisible('#msaBox')) && (await p.textContent('#btnGenerate')).includes('Top-up Order Form'));
  await p.click('#steps div[data-step="4"]'); await p.waitForTimeout(800);
  await p.click('#btnGenerate'); await p.waitForTimeout(900);
  check('Top-up generates a draft Order Form (WhatsApp credits need approval)', (await p.textContent('#busyBox')).includes('Drafts') && store.deals['D-TEST-9'].status === 'Pending approval');
  await p.click('#busyBack'); await p.waitForTimeout(400);
  check('My Deals marks the top-up', (await p.textContent('#dealList')).includes('Top-up of D-TEST-1'));
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(400);
  check('Superadmin sees Delete selected (disabled until a deal is ticked)', (await p.isVisible('#btnDelDeals')) && (await p.isDisabled('#btnDelDeals')));
  await p.check('[data-sel="D-TEST-2"]');
  check('Delete button counts the selection', (await p.textContent('#btnDelDeals')).includes('(1)'));
  p.once('dialog', (d) => d.accept('DELETE'));
  await p.click('#btnDelDeals'); await p.waitForTimeout(600);
  check('Deleted deal disappears from My Deals', !store.deals['D-TEST-2'] && !(await p.textContent('#dealList')).includes('D-TEST-2') && (await p.textContent('#dealList')).includes('D-TEST-1'));
  // ---------- Teams (Amith) ----------
  await p.click('nav a[data-view="teams"]'); await p.waitForTimeout(500);
  const tt2 = await p.textContent('#teamTable');
  check('Teams: hierarchy with designation, reports-to and discount limits', tt2.includes('↳') && tt2.includes('Nihaar Akula') && tt2.includes('10%') && tt2.includes('Final approver'));
  await p.click('#teamAdd'); await p.waitForTimeout(200);
  await p.fill('#teamEdit [data-u=email]', 'ae.one@optculture.com'); await p.fill('#teamEdit [data-u=name]', 'AE One'); await p.selectOption('#teamEdit [data-u=role]', 'Rep');
  await p.selectOption('#teamEdit [data-u=manager_email]', 'varaprasad@optculture.com'); await p.fill('#teamEdit [data-u=region]', 'MEA'); await p.fill('#teamEdit [data-u=phone]', '+971 50 111 0000');
  await p.fill('#teamEdit [data-u=title]', 'Account Executive'); await p.fill('#teamEdit [data-u=discount_limit]', '10');
  await p.screenshot({ path: path.join(out, 'teams.png'), fullPage: true });
  await p.click('#admSave'); await p.waitForTimeout(400);
  check('Teams: new employee saved with designation, manager and 10% limit', M.Users.some((u) => u.email === 'ae.one@optculture.com' && Number(u.discount_limit) === 10 && u.title === 'Account Executive' && u.manager_email === 'varaprasad@optculture.com'), await p.textContent('#toast'));
  // ---------- clients clean-up + select all (Amith) ----------
  await p.click('nav a[data-view="list"]'); await p.waitForTimeout(400);
  check('Select all matching button for Superadmin', await p.isVisible('#btnSelAllDeals'));
  await p.click('#btnLoadClients'); await p.waitForTimeout(300);
  await p.check('#selAllClients'); await p.waitForTimeout(100);
  check('Clients clean-up: select all enables delete (2)', (await p.textContent('#btnDelClients')).includes('(2)') && !(await p.isDisabled('#btnDelClients')));
  p.once('dialog', (d) => d.accept('DELETE'));
  await p.click('#btnDelClients'); await p.waitForTimeout(500);
  check('Clients clean-up: deletes the chosen clients after typing DELETE', JSON.stringify(store.deletedClients) === JSON.stringify(['C-0001', 'C-0002']));
  // ---------- a Rep: live badges by approval level (rep 10%, manager Varaprasad 5%… → set 15%) ----------
  M.Users.find((u) => u.email === 'varaprasad@optculture.com').discount_limit = 15;
  USER = { ok: true, email: 'nihaar@optculture.com', name: 'Nihaar Akula', role: 'Rep' };
  await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('#view-dash:not(.hidden)'); await p.waitForTimeout(600);
  check('Rep: no Approvals, Teams or Admin menu', !(await p.isVisible('nav a[data-view="appr"]')) && !(await p.isVisible('nav a[data-view="teams"]')));
  await p.click('#navNew'); await p.waitForTimeout(300);
  await p.fill('[data-f="client.legalName"]', 'Rep Test LLC'); await p.fill('[data-f="client.website"]', 'dummy.com'); await p.selectOption('#country', 'Egypt'); await p.waitForTimeout(600);
  await p.click('#btnNext');
  await p.fill('[data-f="commercial.stores"]', '10'); await p.check('input[data-arr="commercial.packages"][value="Loyalty"]'); await p.waitForTimeout(700);
  const sp = async (v) => { await p.fill('input[data-map="commercial.specialPrices"][data-key="Loyalty"]', v); await p.waitForTimeout(900); return p.textContent('[data-sp-badge="Loyalty"]'); };
  check('Rep 10% off standard 75 (67.5) → within own limit', (await sp('67.5')).includes('Within your limit'));
  check('Rep 12% off (66) → reporting manager Varaprasad', (await sp('66')).includes('Varaprasad SN (manager)') && (await p.textContent('#side')).includes('Reporting manager approval required'));
  await (await p.$('#view-deal .step[data-step="2"]')).screenshot({ path: path.join(out, 'rep-manager-approval.png') });
  check('Rep 15% off (63.75) → still the manager (limits from the standard price, not stacked)', (await sp('63.75')).includes('Varaprasad SN (manager)'));
  check('Rep 16% off (63) → Amith', (await sp('63')).includes('Needs approval: Amith'));
  await p.click('#btnNext'); await p.waitForTimeout(400);
  check('Payment terms dropdown: Monthly / Quarterly / Half-yearly / Annually', JSON.stringify(await p.$$eval('[data-f="commercial.billingCycle"] option', (o) => o.map((x) => x.value))) === JSON.stringify(['Monthly', 'Quarterly', 'Half-yearly', 'Annually']));
  check('No page errors', errors.length === 0); if (errors.length) console.log(errors);
  await b.close();
})();
