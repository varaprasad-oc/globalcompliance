# Role-by-role test (after the 2026-12-19 release)

Use test clients (e.g. "Test Co – Nihaar 1"). Delete them at the end (step 7). Each person signs in with their own @optculture.com account.
Accounts: **Amith** (Superadmin), **Varaprasad** (Manager), **Nihaar** + **Muskan** (Reps under Varaprasad), **Chandra** (Manager, no team).

## 0. Set-up (Amith)
1. Open https://salestools.optculturecx.com. The address bar must still show salestools.optculturecx.com after the app loads.
2. **Teams**: set discount limits: Nihaar 10, Muskan 10, Varaprasad 15, Chandra 15. Add missing phone numbers (Amith, Nihaar, Muskan).
3. Check the hierarchy: Nihaar ↳ and Muskan ↳ under Varaprasad.

## 1. URL check (anyone)
1. Chrome, signed in: salestools.optculturecx.com opens the app; the URL never changes.
2. Chrome incognito (not signed in): after ~12 s a "Sign in to continue" panel. Sign in (new tab) → "I have signed in – reload" → app opens.
3. Safari (optional): use "Open the app directly", which works; the URL is Google's.
4. salestools.optculturecx.com/app always opens the app on Google directly.

## 2. Rep – Nihaar
1. New deal, leave Website empty → can't continue; message suggests dummy.com. Enter dummy.com → OK.
2. Payment terms: the dropdown has Monthly / Quarterly / Half-yearly / Annually. Pick **Quarterly**.
3. **Deal A – list price**: no approval badge. Generate the Order Form. Open the PDF: no blank pages, no table split across pages, price lines show "(USD … per quarter)".
4. **Deal B – 8% off** a price line: badge "Within your limit (10%)". Generates without approval (logged as "Within own limit").
5. **Deal C – 12% off**: badge "Needs approval: Varaprasad (manager)". Generate → status "approval required"; Varaprasad gets an email.
6. **Deal D – 16% off**: badge "Needs approval: Amith". Amith gets the email.
7. Nihaar sees only his own deals on Dashboard and My Deals; no Approvals, Teams or Delete.

## 3. Rep – Muskan
1. Dashboard and My Deals: none of Nihaar's deals are visible.
2. Create one deal at 5% off (within limit) → generates.

## 4. Manager – Varaprasad
1. Dashboard / My Deals: sees his own, Nihaar's and Muskan's deals; nothing of Chandra's.
2. **Approvals**: Deal C is listed (level Manager, max discount 12%). Deal D is **not** (it's above his 15%).
3. Approve Deal C with a comment → Nihaar emailed; deal shows "approved"; Nihaar can now send it to the client.
4. His own deal at 14% off → "Within your limit (15%)". At 16% off → "Needs approval: Amith".
5. No Teams screen, no Delete.

## 5. Manager – Chandra
1. Sees only his own deals; Approvals is empty (no team).

## 6. Superadmin – Amith
1. Dashboard: all deals from everyone; the "Exceptions vs live" card counts Within limit / Manager / Amith / Approved / Rejected.
2. **Approvals**: Deal D (level Amith) and Varaprasad's 16% deal → approve one, reject one with a comment. Owners are emailed.
3. **Own deal at 20% off**: saves and generates as usual, then shows **Approve now** on the deal → approve → logged in the Approvals tab (level SUPERADMIN, approver amith@).
4. **Client flow** on Deal C (approved): Send to client (use a personal email as the client) → client opens salestools.optculturecx.com/accept/… → email code → Verify → Accept. Rep and Amith both get the signed copy.
5. MSA stage: add a §7 deviation → Amith approves → client accepts the MSA → deal is **Won**. Create a **top-up** on the Won deal.
6. Master Sheet → Approvals tab: rows for B (Within own limit), C (Manager, Varaprasad), D and Amith's own (Superadmin) with level, approver_email and max_discount.
7. **Clean-up**: My Deals → filter "Test Co" → **Select all matching** → Delete. Clients clean-up card → load → select the test clients → Delete.

## 7. Emails
Every app email (approval requests, decisions, client links, signed copies, access requests) comes **from amith@optculture.com** (after Amith's deployments are live).
