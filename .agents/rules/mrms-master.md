---
description: "MRMS Master Development Instructions and Guidelines"
always_on: true
---
# MRMS Master Development Directives

1. Strictly single-user application owned solely by Hammad. No multi-user roles, employee/manager accounts, or registration.
2. Advance payment & credit ledger must accept overpayments and retain excess as advance credit.
3. Mid-month rent proration must be supported and configurable.
4. One tenant can rent multiple shops; unit-level history and contracts must remain independent.
5. All financial transactions must be atomic, audit-logged, and reversible via auditable entries (never deleted).
6. Progressive Web App (PWA) support enabled with responsive UI for laptop and mobile.
7. Central PostgreSQL database shared across all client devices.
