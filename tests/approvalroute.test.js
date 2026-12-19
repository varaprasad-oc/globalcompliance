const C = () => global.__ctx;

const users = [
  { email: 'amith@optculture.com', name: 'Amith', role: 'Superadmin', manager_email: '', active: true, discount_limit: '' },
  { email: 'head@optculture.com', name: 'Sales Head', role: 'Manager', manager_email: 'amith@optculture.com', active: true, discount_limit: 20 },
  { email: 'vp@optculture.com', name: 'Varaprasad', role: 'Manager', manager_email: 'head@optculture.com', active: true, discount_limit: 15 },
  { email: 'nihaar@optculture.com', name: 'Nihaar', role: 'Rep', manager_email: 'vp@optculture.com', active: true, discount_limit: 10 },
  { email: 'norep@optculture.com', name: 'No Limit Rep', role: 'Rep', manager_email: 'vp@optculture.com', active: true, discount_limit: '' }
];
const item = (std, offered) => ({ area: 'Subscription', item: 'Loyalty', reference: std, proposed: offered, diffPct: Math.round((offered / std - 1) * 10000) / 10000, note: '' });
const route = (owner, items) => C().approvalRoute(users, owner, items);

test('Approval route: limits are % from the standard price, never stacked (100 → 90 rep, 85 manager, below → Amith)', () => {
  eq(route('nihaar@optculture.com', [item(100, 90)]).level, 'SELF', '10% = rep limit');
  const m = route('nihaar@optculture.com', [item(100, 86)]);
  eq([m.level, m.approverEmail, m.approverName], ['MANAGER', 'vp@optculture.com', 'Varaprasad'], '14% → reporting manager');
  eq(route('nihaar@optculture.com', [item(100, 85)]).level, 'MANAGER', '15% exactly → manager');
  eq(route('nihaar@optculture.com', [item(100, 84)]).approverEmail, 'head@optculture.com', '16% → next manager up (20%)');
  eq(route('nihaar@optculture.com', [item(100, 79)]).level, 'SUPERADMIN', '21% → Amith');
  eq(route('norep@optculture.com', [item(100, 99)]).level, 'MANAGER', 'no own limit: any discount needs the manager');
});

test('Approval route: biggest single line decides; special lines always go to Amith', () => {
  eq(route('nihaar@optculture.com', [item(100, 95), item(50, 44)]).level, 'MANAGER', 'one-time fee at 12% decides');
  eq(route('nihaar@optculture.com', [item(100, 95), { area: 'WhatsApp credits', item: 'Promo', reference: null, proposed: 0.05, diffPct: null }]).level, 'SUPERADMIN');
  eq(route('nihaar@optculture.com', [Object.assign(item(100, 99), { note: 'Below floor USD 90' })]).level, 'SUPERADMIN');
  eq(route('nihaar@optculture.com', [{ area: 'MSA special terms', item: '§7', text: 'Liability cap 2x' }]).level, 'SUPERADMIN');
  eq(route('amith@optculture.com', [item(100, 99)]).level, 'SUPERADMIN', 'Amith\'s own deals: approve on the deal');
  eq(route('vp@optculture.com', [item(100, 86)]).level, 'SELF', 'manager within own 15%');
  eq(route('vp@optculture.com', [item(100, 84)]).approverEmail, 'head@optculture.com', 'manager\'s own deal above own limit goes up the line');
  eq(route('vp@optculture.com', [item(100, 70)]).level, 'SUPERADMIN');
  const off = users.map((u) => u.email === 'vp@optculture.com' ? Object.assign({}, u, { active: false }) : u);
  eq(C().approvalRoute(off, 'nihaar@optculture.com', [item(100, 86)]).approverEmail, 'head@optculture.com', 'inactive manager is skipped');
  eq(C().discountLimit({ discount_limit: 10 }), 0.1); eq(C().discountLimit({ discount_limit: 0.15 }), 0.15); eq(C().discountLimit({}), 0);
});

test('Approval decisions: Superadmin any, manager only their own routed items', () => {
  const a = { level: 'MANAGER', approver_email: 'vp@optculture.com' };
  eq(C().canDecideApproval({ ok: true, role: 'Superadmin', email: 'amith@optculture.com' }, a), true);
  eq(C().canDecideApproval({ ok: true, role: 'Manager', email: 'vp@optculture.com' }, a), true);
  eq(C().canDecideApproval({ ok: true, role: 'Manager', email: 'head@optculture.com' }, a), false);
  eq(C().canDecideApproval({ ok: true, role: 'Manager', email: 'vp@optculture.com' }, { level: 'SUPERADMIN', approver_email: 'amith@optculture.com' }), false);
  eq(C().canDecideApproval({ ok: true, role: 'Rep', email: 'nihaar@optculture.com' }, a), false);
});

test('Evaluation with owner: within own limit needs no approval (logged as Within own limit)', () => {
  const { sampleDeal } = require('./fixtures');
  const M = JSON.parse(JSON.stringify(global.M)); M.Users = users;
  const d = JSON.parse(JSON.stringify(sampleDeal));
  const std = C().evaluateDeal(M, d).quote.packages[0].standardPricePerSite;
  d.commercial.specialPrices = { [d.commercial.packages[0]]: Math.round(std * 0.92) };
  const ev = C().evaluateDeal(M, d, 'nihaar@optculture.com');
  eq([ev.needsApproval, ev.approval.level], [false, 'SELF']);
  eq(C().dealRecord(d, ev, 'nihaar@optculture.com', '2026-12-19', null).approval_status, 'Within own limit');
  const ev2 = C().evaluateDeal(M, d, 'norep@optculture.com');
  eq([ev2.needsApproval, ev2.approval.level], [true, 'MANAGER']);
  eq(C().evaluateDeal(M, d).approval, undefined, 'no owner → old behaviour');
});

test('Approval ladder for live badges: own limit, managers up the line, Amith', () => {
  eq(C().approvalLadder(users, 'nihaar@optculture.com').map((l) => [l.level, l.name, l.pct]),
    [['SELF', 'Nihaar', 0.1], ['MANAGER', 'Varaprasad', 0.15], ['MANAGER', 'Sales Head', 0.2], ['SUPERADMIN', 'Amith', 1]]);
  eq(C().approvalLadder(users, 'amith@optculture.com').map((l) => [l.level, !!l.self]), [['SUPERADMIN', true]]);
  eq(C().approvalLadder(users, 'nobody@optculture.com'), []);
});
