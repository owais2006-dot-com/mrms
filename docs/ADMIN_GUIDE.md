# Administrator Guide

For market staff and administrators. Everything below is done in the web app; no technical knowledge needed.

**Golden rules:** nothing important is ever really deleted (it goes to the Recycle Bin) · payments are never edited or deleted (they are *voided* or *corrected*) · every important action is recorded in the Audit Log.

## First sign-in
Your administrator gives you a username and a **temporary password**. On first sign-in you must choose a new password (10+ characters, letters and numbers, not containing your username). After 5 wrong attempts the account locks for 15 minutes (a Super Admin can unlock it in **Users**).

## Set up the market (once)
1. **Settings → Market**: market name, address, phone, logo (shown on receipts). **Currency** (default PKR / "Rs."). **Receipts**: number prefix (e.g. `MR` → `MR-2026-000123`). **Rent rules**: due day, grace days, late fee, default increase %. *(Super Admin only, except rent rules and notifications.)*
2. **Sections → Add section** (e.g. code `A`, name "Section A"). Repeat for B, C, D… Add more at any time.
3. **Add shops and stalls:** open the section → **Bulk generate** → choose *Shop*, count `20` → creates `A-S01 … A-S20`. Repeat with *Stall* → `A-ST01 … A-ST20`. To add a single unit use **Add unit** (you may type a custom code). New unit types (e.g. Kiosk) can be added via the API/unit-type endpoint.
4. *(Optional)* **Import** existing tenants/units from Excel/CSV (see below).

## Daily work
**Add a tenant** — Tenants → *Add tenant*. CNIC format `12345-1234567-1` (dashes optional); phone like `0300 1234567`. Search by name, CNIC, phone, unit or business.

**Create a contract** — Contracts → *New contract*. Pick the tenant and a **vacant** unit (type to search), dates, rent, security deposit, annual increase %. The unit becomes *Occupied*; rent history starts.

**Generate monthly rent** — happens automatically on the 1st (and on startup if the server was off). To run manually: Rent → Monthly Rent → *Generate rent*. Safe to repeat: it never creates duplicates.

**Record a payment** — Payments → *Record payment* (or from a tenant / a rent row's *Pay* button). "Pay oldest months first" or "Choose months". Partial payments are fine (Rs. 30,000 of 50,000 leaves 20,000 and status *Partial*). Paying more than is owed is blocked.

**Print a receipt** — open the payment → *Print receipt* or *PDF*. Receipt numbers are unique and never reused.

**Wrong payment?** Open it → **Void** (reason required): the balance returns and a reversal is posted; or **Correct**: voids it and records the right one in one step. Both the old and new entries stay visible.

**Rent changes** — Unit page → *Change rent* (effective from the 1st of a month). Old rent stays in the rent history. Scheduled yearly increases apply automatically (or *Apply due increases*).

**Tenant moves shop** — Contract → *Move to another unit*. Both units keep their history.
**Tenant leaves** — Contract → *Terminate*. The unit becomes vacant; tenant becomes *Former*; all history stays.
**Renew** — Contract → *Renew*.

**Overdue & reminders** — Rent → *Overdue*; *Pending* has "Due today" and "Upcoming" tabs. The bell shows alerts (overdue rent, expiring contracts, vacant units, backup problems). The system never messages tenants by itself.

**Reports** — Reports: pick a report and filters; export **PDF / Excel / CSV** or **Print**. Numbers always come live from the database.

**Documents** — open a tenant/unit/contract/payment → *Documents* tab → upload (PDF/JPG/PNG/WebP, max 10 MB), preview, download.

## Deleting and restoring
Delete asks for a **reason** and moves the record to **Administration → Recycle Bin**. A Super Admin can **Restore** it, or **Delete forever** (needs typed confirmation, password, reason; impossible for anything with contract/rent/payment history). Payments, receipts, rent records and audit logs can never be deleted.

## Import from Excel/CSV
Administration → Import → choose *Tenants* or *Units* → **Download template** → fill it → **Choose file & preview**. You see how many rows are OK / errors / duplicates; **nothing is saved yet**. Review, then **Import**. Duplicates are skipped, never overwritten. A mistake? **Undo import** (records go to the Recycle Bin).

## Users, roles, audit
Administration → **Users**: add, edit role, disable, reset password, unlock, delete (reason). **Roles**: tick what each role may do (changes apply immediately; Super Admin always has everything). **Audit Logs**: who did what, when, old → new values; *Verify integrity* proves the log was not altered.

## Backups (Super Admin)
Administration → **Backups** shows last backup, next scheduled times and protection status. Red banners mean action is needed (e.g. no second location configured).
- **Create backup now** — runs in the background and is verified automatically.
- **Verify** — re-checks a backup (checksums, decryption, and a real test restore).
- **Download** — the encrypted file (useless without the encryption key — keep the key safe).
- **Restore** — see `RECOVERY.md`. It always makes a safety backup first.

## Demo data
`npm run seed-demo` creates a fully populated demo market for training. **Settings → Demo data → Remove all demo data** deletes only demo records; your real data is never touched.
