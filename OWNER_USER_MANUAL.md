# Market Rent Management System (MRMS) — Owner User Manual

**Prepared For:** Hammad  
**Role:** Sole Owner & Super Administrator  
**Application Version:** 2.0 Production Ready  
**Platform:** Progressive Web App (Laptop & Mobile)  

---

## Welcome, Hammad!

Welcome to your dedicated **Market Rent Management System (MRMS)**. 

MRMS has been custom-crafted specifically for your market operations. It is a **strictly single-user application**—you are the sole administrator and owner. There are no manager accounts, accountant accounts, or employee logins. Every transaction, receipt, and report is under your direct control, synchronized in real-time across your laptop and smartphone from a single central database.

---

## 1. Quick Start & Multi-Device Access

### Accessing From Your Laptop
1. Open your web browser (Chrome, Edge, Safari, Firefox).
2. Navigate to your secure MRMS domain (e.g., `https://rent.yourdomain.com`).
3. Log in with your username (`Hammad`) and your secure password.
4. *(Optional)* Click the **Install MRMS** icon in your browser's address bar to install MRMS as a desktop application.

### Accessing From Your Mobile Phone (iPhone & Android)
Your mobile phone connects to the exact same database as your laptop. You can record payments and issue receipts right while walking through the market!

- **On iPhone (Safari):**
  1. Open Safari and navigate to your MRMS URL.
  2. Tap the **Share** button (box with upward arrow) at the bottom.
  3. Select **Add to Home Screen**, then tap **Add**.
  4. The MRMS icon will appear on your phone screen. Tapping it opens MRMS as a full-screen mobile app!
- **On Android (Chrome):**
  1. Open Google Chrome and visit your MRMS URL.
  2. Tap the 3 dots in the top right corner.
  3. Tap **Install app** or **Add to Home screen**.

### Active Device Sessions & Security
In your **Profile** page (`Click your avatar / Hammad -> Profile`), you can see all devices currently logged into your account (e.g. "Windows Laptop - Chrome" and "iPhone - Safari").
- If you ever lose a phone or leave a session open on another computer, you can click **"Sign out other sessions"** or **"Revoke"** to instantly disconnect that device.

---

## 2. Navigating the Dashboard

The dashboard provides a real-time command center calculated directly from your database records:

- **Quick Stats:**
  - **Total Shops & Stalls:** Total rentable units in your market.
  - **Occupied vs Vacant:** Live occupancy tracking.
  - **Active Tenants:** Total number of distinct active tenants.
  - **Advance Credit Balance:** Total unallocated advance payments held across all tenants.
  - **Security Deposits Held:** Total segregated deposit funds currently protected.
- **Monthly Rent Snapshot:**
  - **Expected Rent:** Total rent scheduled for the current month.
  - **Rent Collected:** Total rent paid and allocated so far this month.
  - **Outstanding & Overdue Rent:** Rent due and rent past grace period.
  - **Collection Rate (%):** Live percentage progress bar.
- **Overdue Tenant Alerts:** An alert banner highlights any tenants whose grace period has expired, allowing you to follow up immediately.
- **Collection Trends:** Visual chart showing collection history over past months.
- **Recent Activity:** Real-time log of payments recorded and contracts created.

---

## 3. Managing Markets, Sections & Units

### Sections
Your market can be divided into sections (e.g. Ground Floor, First Floor, Block A, Electronics Wing):
1. Navigate to **Market -> Sections**.
2. Click **New Section** to create a section code and title.
3. Each section tracks its own shops, expected rent, and occupancy rate.

### Shops & Stalls (Units)
1. Navigate to **Market -> Units**.
2. Click **New Unit**.
3. Specify:
   - **Unit Code:** (e.g. `GF-01`, `ST-05`).
   - **Section:** Choose the appropriate market section.
   - **Unit Type:** Shop, Stall, Kiosk, or Warehouse.
   - **Default Monthly Rent:** Benchmark rent for this unit.
   - **Area (sq ft):** Size of the shop.
4. **Vacant Units Filter:** Click **Vacant Units** in the sidebar to quickly see all available shops ready to be rented.

### Transferring a Tenant Between Units
If a tenant moves from Shop 1 to Shop 5:
1. Open the tenant's active contract on Shop 1.
2. Click **Move to another unit**.
3. Select the new vacant unit, set the effective date, and enter any new agreed rent.
4. MRMS automatically closes the old contract, occupies the new unit, and preserves full historical records for both shops.

---

## 4. Tenant Management & Multi-Shop Tenants

### Creating a Tenant
1. Navigate to **Tenants** and click **New Tenant**.
2. Enter tenant details:
   - Full Name, Father's/Husband's Name.
   - CNIC Number (formatted automatically as `XXXXX-XXXXXXX-X`).
   - Primary Phone and Alternate Phone.
   - Residential Address, Business Name, and Emergency Contact.
3. **Documents:** On the tenant profile, upload their photograph, CNIC Front image, and CNIC Back image.

### One Tenant Rents Multiple Shops
A tenant can rent multiple shops or stalls at the same time (e.g. Shop 01, Shop 02, and Stall 03).
MRMS provides complete multi-shop architecture:
- When viewing the tenant's profile, the **Rented Units** breakdown lists:
  - Each individual shop/stall code.
  - Individual contract reference and dates.
  - Individual monthly rent for each shop.
  - Individual security deposit for each shop.
  - Individual outstanding rent and advance balance.
- Below the breakdown, you see the **Combined Tenant Summary** showing total monthly rent, total deposits, and net balance across all their rented units.

---

## 5. Contract Management & Mid-Month Proration

### Creating a Contract
1. Navigate to **Contracts -> New Contract**.
2. Select the tenant and vacant unit.
3. Set the **Start Date** and **End Date**.
4. Set the **Monthly Rent** and **Security Deposit**.
5. Set the **Due Day** (default is 5th of each month) and **Grace Days** (default is 5 days).
6. **Annual Rent Increase %:** (e.g. 10% every 12 months) — MRMS will compound and track revisions automatically.
7. **Mid-Month Rent Proration:**
   - If a contract starts mid-month (e.g. March 16th), keep **"Mid-month rent proration"** checked.
   - MRMS will calculate rent for March proportionally:
     $$\text{Rent Due} = \text{Monthly Rent} \times \frac{\text{Days Remaining}}{\text{Days in Month}}$$
   - Full calculation details (`PRORATED: 16/31 days`) are stored permanently for clear transparency.

---

## 6. Monthly Rent Generation

Monthly rent records are generated on the 1st of every month.

1. Navigate to **Rent**.
2. Click **Generate Monthly Rent**.
3. Choose the month (e.g. `2026-12`).
4. Click **Generate**.

> [!IMPORTANT]
> **Idempotent & Safe:** Rent generation is safe to run multiple times. If you add a new shop contract later in the month, simply click "Generate Monthly Rent" again—MRMS will bill the new contract without duplicating existing bills!

---

## 7. Recording Partial Rent Payments (Essential Feature)

MRMS allows you to accept partial payments easily without forcing the tenant to clear their entire balance.

### Example Scenario:
- **Tenant's Previous Balance:** Rs. 25,000
- **Tenant Pays:** Rs. 3,000 in Cash

### How to Record:
1. Click **Payments -> Record Payment** (or click **Record Payment** directly on the Tenant's page).
2. Select the Tenant.
3. The modal displays: `Outstanding rent: Rs. 25,000`.
4. Enter **Amount:** `3000`.
5. Select **Method:** `Cash` (or Bank Transfer / Cheque).
6. Click **Record Payment**.

### What Happens:
- MRMS immediately accepts the Rs. 3,000.
- Rs. 3,000 is credited to the oldest unpaid month.
- The remaining balance becomes **Rs. 22,000**.
- A receipt is generated instantly showing:
  - **Total Received:** Rs. 3,000
  - **Remaining Outstanding:** Rs. 22,000
  - **Received By:** Hammad

---

## 8. Advance Payment & Credit Ledger (Mandatory Module)

When a tenant pays more than their outstanding rent, MRMS **never rejects the payment**. Any surplus is automatically retained in the tenant's **Advance Credit Ledger** for future rent!

### Example Scenario:
- **Tenant's Previous Arrears:** Rs. 500
- **Current Month Rent:** Rs. 3,000
- **Total Due:** Rs. 3,500
- **Tenant Pays:** Rs. 4,000

### How to Record:
1. Click **Record Payment**.
2. Select the Tenant.
3. Enter **Amount:** `4000`.
4. MRMS displays a blue notice:
   > *Overpayment detected: Rs. 500.00 will be retained as Advance Credit in the tenant's ledger and can be applied toward future months.*
5. Click **Record Payment**.

### Result:
- Rs. 500 clears the previous arrears (`PAID`).
- Rs. 3,000 clears current rent (`PAID`).
- **Rs. 500 is stored as an available Advance Credit**.
- The tenant's outstanding balance becomes **Rs. 0.00**.
- The receipt shows:
  - **Amount Received:** Rs. 4,000.00
  - **Rent Allocated:** Rs. 3,500.00
  - **Advance Credit Created:** Rs. 500.00
  - **Available Advance Balance:** Rs. 500.00

### Applying Advance Credit to Future Rent:
When the next month's rent (Rs. 3,000) arrives:
- **Automatic Allocation:** When generating next month's rent, available advance credits can automatically offset the dues.
- **Manual 1-Click Allocation:** In **Tenant Detail -> Advance Credit tab**, click **"Apply Advance Credit"**. Select the unpaid month and specify the amount (e.g. Rs. 500). Remaining rent payable becomes Rs. 2,500!

---

## 9. Security Deposit Management

Security deposits are kept strictly isolated from rent and advance funds:
- **Never Counted as Rent Income:** Deposits are liabilities held in escrow and are never counted in rent collection or income reports.
- **Recording Deposits:** Navigate to **Tenant Detail -> Security Deposits** tab (or Contract view) and click **Record Deposit**.
- **Refunding Deposits:** When a tenant leaves in good standing, click **Refund Deposit** to record an audited refund.
- **Adjusting for Damages:** If repairs are required upon exit, click **Adjust Deposit** to document the deduction with an audit reason.

---

## 10. Professional Receipts (A4 & 80mm Thermal)

Every payment generates an official, printable receipt:

1. Open any payment record under **Payments**.
2. Click **Download PDF** or **Print**.
3. **Format Selection:**
   - **A4 Standard Format:** Complete full-page formal receipt suitable for office records and PDF emailing.
   - **80mm Compact Slip:** Optimized for compact Bluetooth or USB thermal receipt printers (POS slip style).
4. **Receipt Contents:**
   - Market Name & Address.
   - Unique Receipt Number (e.g. `MR-2026-000001`).
   - Tenant Name & Tenant ID.
   - Unit Number and Section.
   - Payment Date & Payment Method.
   - Itemized Rent Allocations.
   - Advance Credit Created or Applied.
   - Remaining Tenant Outstanding Balance.
   - Official Signoff: **"Received by: Hammad"**.

---

## 11. Generating & Exporting Reports

MRMS includes all 15 live financial and operational reports under **Reports**:

1. **Daily Collection Report:** Live list of every payment received on a specific day.
2. **Monthly Collection Report:** Complete month-by-month breakdown of expected, collected, and pending rent.
3. **Annual Collection Report:** Full 12-month summary of rent performance.
4. **Outstanding Rent Report:** Every unpaid and partially paid unit across the market.
5. **Overdue Rent Report:** Units past due date + grace days with days overdue.
6. **Tenant Ledger Report:** Full debit and credit audit trail for tenants.
7. **Unit Ledger Report:** Shop-by-shop occupancy and rent collection history.
8. **Contract Report:** Active, renewed, and expired rental agreements.
9. **Occupancy & Section Report:** Expected vs collected and occupancy rate per market section.
10. **Vacant Units Report:** All vacant shops and stalls ready for lease.
11. **Security Deposit Report:** Complete ledger of deposits held, adjusted, or refunded.
12. **Advance Credit Report:** All unallocated advance credit balances across tenants.
13. **Late Fee Report:** Assessed late fees and penalty collections.
14. **Payment Method Report:** Collections grouped by Cash, Bank Transfer, and Cheque.
15. **Income Summary Report:** Audited net rent income excluding deposits and advance credits.

### Exporting Reports
For any report, you can click:
- **PDF:** Formatted PDF document.
- **Excel:** Excel `.xlsx` spreadsheet for external accounting.
- **CSV:** Raw comma-separated data.
- **Print:** Clean print stylesheet ready for your printer.

---

## 12. Document Storage & Evidence

You can attach documents directly to tenants and contracts:
- **Tenant Documents:** CNIC Front, CNIC Back, Photograph, Business Registration.
- **Contract Documents:** Signed Tenancy Agreement, Affidavit, Undertakings.
- **Payment Evidence:** Bank transfer deposit slips, cheque images.
- **In-App Preview:** Click **Preview** on any document to view PDFs or high-resolution images instantly inside the app without downloading.

---

## 13. Backups & Disaster Recovery

Your database is automatically backed up every night at 02:00 AM.
- **AES-256 Encryption:** Backups are protected with enterprise-grade encryption.
- **Local + Offsite:** Copies are stored on the server and mirrored to your offsite backup drive.
- **Restoration:** In the event of server replacement, your full database can be restored in under 2 minutes.

---

## Summary of Owner Controls

| Feature | Where to Find It | What It Does |
| :--- | :--- | :--- |
| **Record Payment** | Payments -> Record Payment | Records cash, bank transfers, partial payments, and overpayments. |
| **Apply Advance Credit** | Tenant Detail -> Advance Credit | Applies stored advance balance to future rent bills. |
| **Record Deposit** | Tenant Detail -> Security Deposits | Records segregated security deposits. |
| **Generate Rent** | Rent -> Generate Monthly Rent | Generates monthly rent bills for all active contracts. |
| **View Reports** | Reports | Displays all 15 financial and operational reports with export. |
| **Device Sessions** | Profile -> Active Sessions | View and revoke active logins on your phone or laptop. |
| **Dark Mode** | Header Sun/Moon Icon | Toggles comfortable Dark / Light theme. |

If you ever need assistance or need to change your server settings, refer to `DEPLOYMENT_GUIDE.md` or contact your system administrator.
