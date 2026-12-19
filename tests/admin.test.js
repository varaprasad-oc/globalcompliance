const { sampleDeal, ctx } = require('./fixtures');
const C = () => global.__ctx;

test('Admin row validation: users, discounts, fx, tiers, features, templates', () => {
  const H = (t) => C().SEED[t].headers;
  let r = C().coerceAdminRow('Users', H('Users'), { email: 'New.Rep@OptCulture.com', name: 'New Rep', role: 'Rep', manager_email: 'varaprasad@optculture.com', region: 'MEA', phone: '+971 50 123 4567', active: 'TRUE' });
  eq([r.ok, r.row.email, r.row.active], [true, 'new.rep@optculture.com', true]);
  { const e = C().coerceAdminRow('Users', H('Users'), { email: 'x@gmail.com', role: 'Boss' }).errors.join(' | ');
    ['@optculture.com', 'Role must be', 'Full name', 'Region', 'phone'].forEach((k) => eq(e.indexOf(k) !== -1, true, k)); }
  eq(C().coerceAdminRow('Markets', H('Markets'), { market: 'X', discount: 25 }).errors, ['discount must be between 0 and 0.99 (e.g. 0.25 for 25%)']);
  eq(C().coerceAdminRow('Packages', H('Packages'), { package: 'Loyalty', price_per_site_month: 'abc' }).errors, ['price_per_site_month must be a number']);
  eq(C().coerceAdminRow('Currencies', H('Currencies'), { code: 'QAR', fx_rate: 0 }).ok, false);
  eq(C().coerceAdminRow('CommsTiers', H('CommsTiers'), { tier_id: 'T', list_usd: 100, floor_usd: 200 }).errors, ['floor_usd cannot be above list_usd']);
  eq(C().coerceAdminRow('Features', H('Features'), { feature: 'F', Engagement: 'Yes', Loyalty: 'Included', Advanced: 'Add-on' }).ok, false);
  eq(C().coerceAdminRow('Templates', H('Templates'), { doc_type: 'MSA', language: 'AR', file_id: 'abc', active: true }).ok, true);
  eq(C().coerceAdminRow('Deals', ['deal_id'], { deal_id: 'x' }).ok, false, 'records tabs are not editable');
});

test('Price snapshot keeps old prices after a price-list change', () => {
  const M = JSON.parse(JSON.stringify(global.M));
  const snap = C().pricingSnapshot(M);
  M.Packages.find((p) => p.package === 'Loyalty').price_per_site_month = 200;  // later price rise
  const deal = { market: 'Developed', currency: 'USD', stores: 5, ecomSites: 0, packages: ['Loyalty'] };
  eq(C().buildQuote(M, deal).packages[0].standardPricePerSite, 200, 'new deals use the new price');
  eq(C().buildQuote(C().withSnapshot(M, snap), deal).packages[0].standardPricePerSite, 125, 'old deal keeps 125');
  eq(C().withSnapshot(M, snap).Users === M.Users, true, 'non-pricing tabs stay current');
});

test('Clone drops document numbers and the price snapshot', () => {
  const d = JSON.parse(JSON.stringify(sampleDeal)); d.docNos = { PROPOSAL: 'OC-P-2026-0001' }; d.pricingSnapshot = { takenAt: 'x' }; d.approvalNote = 'n';
  const c = C().cloneDeal(d, 'D-9');
  eq([c.docNos, c.pricingSnapshot, c.approvalNote], [undefined, undefined, undefined]);
});

test('Available languages come from active templates', () => {
  const M = JSON.parse(JSON.stringify(global.M));
  M.Templates = [{ doc_type: 'MSA', language: 'EN', file_id: 'a', active: true }, { doc_type: 'MSA', language: 'AR', file_id: 'b', active: true },
    { doc_type: 'ORDER_FORM', language: 'AR', file_id: 'c', active: false }];
  eq(C().availableLanguages(M), { PROPOSAL: [], ORDER_FORM: [], MSA: ['EN', 'AR'] });
});

test('Arabic documents: Arabic dates and Arabic module text with English fallback', () => {
  const M = JSON.parse(JSON.stringify(global.M));
  M.Features.find((f) => f.feature === 'E-receipts').description_ar = 'إيصالات رقمية تفاعلية';
  const deal = JSON.parse(JSON.stringify(sampleDeal));
  const d = C().buildDocData('PROPOSAL', M, deal, C().buildQuote(M, deal.commercial), Object.assign({}, ctx, { language: 'AR' }));
  eq(d.fields.DocDate, '1 نوفمبر 2026');
  eq(d.lists.Modules.find((x) => x.title === 'E-receipts').text, 'إيصالات رقمية تفاعلية');
  eq(/^A flexible loyalty/.test(d.lists.Modules.find((x) => x.title === 'Loyalty').text), true, 'falls back to English when no Arabic text');
  eq(d.language, 'AR');
});

test('Users: required fields, manager dropdown, whole-team visibility, access requests', () => {
  const c = C();
  const users = [
    { email: 'amith@optculture.com', name: 'Amith', role: 'Superadmin', manager_email: '', active: true },
    { email: 'vp@optculture.com', name: 'VP', role: 'Manager', manager_email: 'amith@optculture.com', active: true },
    { email: 'tl@optculture.com', name: 'Team Lead', role: 'Manager', manager_email: 'vp@optculture.com', active: true },
    { email: 'old@optculture.com', name: 'Old Mgr', role: 'Manager', manager_email: '', active: false },
    { email: 'r1@optculture.com', name: 'Rep One', role: 'Rep', manager_email: 'tl@optculture.com', active: true },
    { email: 'r2@optculture.com', name: 'Rep Two', role: 'Rep', manager_email: 'vp@optculture.com', active: true }
  ];
  eq(c.managerOptions(users).map((m) => m.email), ['amith@optculture.com', 'tl@optculture.com', 'vp@optculture.com'], 'active Managers + Superadmin only, by name');
  const base = { email: 'new@optculture.com', name: 'New Person', role: 'Rep', region: 'MEA', phone: '+971 50 123 4567', manager_email: 'tl@optculture.com', active: true };
  eq(c.userRowErrors(base, users), []);
  eq(c.userRowErrors(Object.assign({}, base, { manager_email: '' }), users), ['Please choose the reporting manager for this Rep']);
  eq(c.userRowErrors(Object.assign({}, base, { manager_email: 'r1@optculture.com' }), users), ['Reporting manager must be an active Manager or Superadmin']);
  eq(c.userRowErrors(Object.assign({}, base, { manager_email: 'old@optculture.com' }), users), ['Reporting manager must be an active Manager or Superadmin'], 'inactive manager refused');
  eq(c.userRowErrors(Object.assign({}, base, { role: 'Manager', manager_email: '' }), users), [], 'manager for a Manager is optional');
  eq(c.userRowErrors(Object.assign({}, base, { phone: 'call me' }), users).length, 1);
  eq(c.userRowErrors(Object.assign({}, base, { role: 'Superadmin' }), users, { request: true }), ['Role must be Rep or Manager'], 'Superadmin cannot be requested');
  eq(c.userRowErrors({ email: 'vp@optculture.com', name: 'VP', role: 'Manager', region: 'MEA', phone: '+97150123456', manager_email: 'tl@optculture.com', active: true },
    users.filter((u) => u.email !== 'vp@optculture.com')), ['Circular reporting: tl@optculture.com already reports to vp@optculture.com']);
  eq(c.userRowErrors({ email: 'amith@optculture.com', name: 'Amith', role: 'Manager', region: 'G', phone: '+97150123456', active: true },
    users.filter((u) => u.email !== 'amith@optculture.com')), ['At least one active Superadmin must remain']);
  // whole team: VP sees TL, TL's rep and own rep; TL sees only own rep
  eq(c.teamEmails(users, 'vp@optculture.com').sort(), ['r1@optculture.com', 'r2@optculture.com', 'tl@optculture.com']);
  eq(c.teamEmails(users, 'tl@optculture.com'), ['r1@optculture.com']);
  const vp = { ok: true, email: 'vp@optculture.com', role: 'Manager' }, tl = { ok: true, email: 'tl@optculture.com', role: 'Manager' };
  eq([c.canAccessDeal(vp, 'r1@optculture.com', users), c.canAccessDeal(tl, 'r2@optculture.com', users), c.canAccessDeal(tl, 'r1@optculture.com', users)], [true, false, true]);
  // a reporting loop in the sheet does not hang
  eq(c.teamEmails([{ email: 'a@optculture.com', manager_email: 'b@optculture.com' }, { email: 'b@optculture.com', manager_email: 'a@optculture.com' }], 'x@optculture.com'), []);
  // access requests
  const now = '2026-12-02T10:00:00Z';
  eq(c.accessRequestState({ status: 'Pending', requested_at: '2026-12-01T10:00:00Z' }, now), 'PENDING');
  eq(c.accessRequestState({ status: 'Pending', requested_at: '2026-11-01T10:00:00Z' }, now), 'EXPIRED');
  eq(c.accessRequestState({ status: 'Approved', requested_at: '2026-12-01T10:00:00Z' }, now), 'APPROVED');
  eq(c.accessRequestState(null, now), 'NOT_FOUND');
  const req = { email: 'New@OptCulture.com', name: 'New', role: 'Rep', manager_email: 'tl@optculture.com', region: 'MEA', phone: '+1 555 0100 22', title: '' };
  eq(c.userRowFromRequest(req, { role: 'Manager', manager_email: 'vp@optculture.com' }),
    { email: 'new@optculture.com', name: 'New', role: 'Manager', manager_email: 'vp@optculture.com', region: 'MEA', phone: '+1 555 0100 22', active: true, title: '' });
});

test('PDFs are shared with every manager up the reporting line', () => {
  const users = [{ email: 'a@optculture.com', manager_email: '' }, { email: 'b@optculture.com', manager_email: 'a@optculture.com' }, { email: 'c@optculture.com', manager_email: 'b@optculture.com' }];
  eq(global.__ctx.managersAbove(users, 'c@optculture.com'), ['b@optculture.com', 'a@optculture.com']);
  eq(global.__ctx.managersAbove(users, 'a@optculture.com'), []);
});
