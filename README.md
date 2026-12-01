Market Rent Management System (MRMS)

A Secure, AI-Integrated Market Rental & Financial Management Platform

<p align="center">
  **A Real-World Client Project | Custom Built | Successfully Delivered**
</p>---

About the Project

The Market Rent Management System (MRMS) is a full-stack web application developed as a custom software solution for a real-world private client.

The system was designed to digitize and simplify the daily operations of a commercial rental market, replacing manual record-keeping with a centralized digital management platform.

It provides a complete solution for managing markets, shops, stalls, tenants, rental contracts, monthly rent collection, payments, expenses, financial records, reports, and receipts.

The project was developed according to the client's actual business requirements, with a focus on usability, financial accuracy, security, and reliable data management.

This is not just a demo or academic project. It was developed for a real client and successfully delivered.

Project Information

Detail| Description
Project Name| Market Rent Management System
Abbreviation| MRMS
Project Type| Real-World Client Project
Development Type| Custom Software Development
Client| Private Client
Client Requirements| Custom Business Requirements
Project Status| Successfully Delivered
Application Type| Full-Stack Web Application
Access Model| Private, Single-Owner System
Currency| Pakistani Rupee (PKR)
Timezone| Asia/Karachi

---

Key Features

1. Dashboard & Analytics

- Centralized management dashboard.
- Total markets, shops, stalls, and tenants overview.
- Occupied and vacant unit statistics.
- Monthly rental summaries.
- Payment and outstanding balance overview.
- Financial performance indicators.
- Quick access to important management sections.

2. Market & Property Management

- Create and manage multiple markets.
- Organize markets into sections.
- Manage shops and stalls.
- Generate multiple units in bulk.
- Track occupied and vacant units.
- Filter units by status.
- Search and locate properties quickly.
- Maintain individual unit records and rental history.

3. Tenant Management

- Add and manage tenant profiles.
- Store tenant contact information.
- Maintain CNIC information.
- Upload and manage private tenant documents.
- Assign tenants to shops and stalls.
- Support tenants associated with multiple units.
- View tenant rental history.
- Track outstanding balances.
- Maintain tenant activity records.

4. Rental & Contract Management

- Create and manage rental contracts.
- Track contract start and end dates.
- Automatically identify available units during assignment.
- Manage monthly rental amounts.
- Generate monthly rent records.
- Support prorated rent calculations.
- Track rent increases and rental changes.
- Maintain contract and unit history.

5. Rent Collection & Payment Management

- Dedicated rent collection workflow.
- Record full and partial payments.
- Support multiple payment methods.
- Allocate payments against rental obligations.
- Track outstanding rent.
- Maintain previous arrears.
- Support installment arrangements.
- Manage advance rent credits.
- Track security deposits separately.
- Generate payment records and receipts.
- Maintain payment history.

6. Financial Management

- Daily rental collection tracking.
- Monthly and yearly financial summaries.
- Expense management.
- Cashbook management.
- Cash and bank transaction tracking.
- Daily financial reconciliation.
- Outstanding balance monitoring.
- Advance credit tracking.
- Security deposit records.
- Income and expense reporting.
- Owner financial profile.

7. AI Assistant Integration

MRMS includes an integrated AI Assistant to provide an additional intelligent interaction layer within the rental management platform.

The existing AI functionality is part of the application and is presented as an integrated AI capability rather than a separately trained machine learning model.

Note: The AI Assistant uses the existing implemented functionality. No claim of custom model training or independent ML model development is made.

8. Receipt Generation & Sharing

- Automatic receipt generation.
- Professional A4 receipt format.
- Thermal receipt support.
- 80mm and 58mm receipt layouts.
- Receipt identification numbers.
- Tenant and property details.
- Payment and outstanding balance details.
- Advance credit information.
- Received-by information.
- PDF receipt generation.
- WhatsApp sharing workflow.

9. Reports & Data Management

- Rental collection reports.
- Tenant reports.
- Market and unit reports.
- Outstanding and overdue reports.
- Expense reports.
- Cashbook reports.
- Financial summaries.
- CSV import and export.
- Data backup and recovery capabilities.

10. Tenant & Unit Tracking

- 12-month rental status tracking.
- Paid, partial, late, overdue, and missing rent indicators.
- Monthly payment breakdown.
- Tenant rental performance overview.
- Individual unit rental history.
- Historical rental records.

11. Notifications & Activity Monitoring

- Important activity notifications.
- Rental and payment-related updates.
- Audit logs.
- Activity history.
- Recycle bin functionality.
- Record restoration support.

---

Cybersecurity & Data Protection

Security was considered during the development of MRMS, particularly because the application handles sensitive tenant information and financial records.

The implementation includes the following security-related mechanisms:

- Argon2id password hashing.
- JWT-based authentication.
- Access-token and refresh-token workflow.
- CSRF protection mechanisms.
- Parameterized SQL queries.
- Backend-controlled access to private documents.
- Private document storage.
- Role-restricted single-owner access model.
- Audit logging.
- Data backup and recovery mechanisms.

Security Design

MRMS follows a private, single-owner access model.

- No public user registration.
- No unnecessary staff or manager accounts.
- Owner-controlled application access.
- Sensitive operations handled through the backend.
- Private tenant documents are not intended for public access.

Security features and controls should be independently tested in the deployed environment before making production security guarantees.

---

Technology Stack

Frontend

- React 19
- TypeScript
- Vite
- Tailwind CSS
- TanStack Query

Backend

- Node.js
- Express.js
- TypeScript
- REST API architecture

Database & Storage

- PostgreSQL
- Supabase PostgreSQL
- Supabase Private Storage
- Raw SQL
- node-pg-migrate

Security & Additional Technologies

- Argon2id
- JSON Web Tokens (JWT)
- CSRF protection
- Puppeteer
- PDF generation
- CSV import/export

---

System Architecture

The application follows a frontend-backend-database architecture.

flowchart TD
    A[Owner / Super Admin] --> B[React Frontend]
    B --> C[Express REST API]
    C --> D[Authentication & Security]
    C --> E[Business Logic]
    E --> F[PostgreSQL Database]
    E --> G[Private Document Storage]
    E --> H[Receipt & PDF Generation]
    E --> I[AI Assistant Integration]
    F --> J[Reports & Analytics]

Application Workflow

1. The owner accesses the application.
2. The frontend communicates with the backend through REST APIs.
3. The backend validates authentication and requests.
4. Business logic processes rental and financial operations.
5. Data is stored and retrieved from the database.
6. The application displays updated information and generates reports or receipts.

---

Installation & Local Development

Prerequisites

Install the following:

- Node.js
- npm
- PostgreSQL database
- Git

1. Clone the Repository

git clone https://github.com/owais2006-dot-com/YOUR-REPOSITORY.git

cd YOUR-REPOSITORY

Replace "YOUR-REPOSITORY" with the actual GitHub repository name.

2. Install Backend Dependencies

npm install --prefix backend

3. Install Frontend Dependencies

npm install --prefix frontend

4. Configure Environment Variables

Create the required environment configuration files according to the project's backend and frontend environment variable definitions.

Example placeholders:

DATABASE_URL=your_database_connection
JWT_SECRET=your_secure_secret
SUPABASE_URL=your_supabase_url
SUPABASE_SERVICE_ROLE_KEY=your_private_service_key

Use the actual variable names required by the application. Never publish real credentials or secret keys.

5. Start the Backend

npm run dev --prefix backend

6. Start the Frontend

Open another terminal:

npm run dev --prefix frontend

7. Open the Application

Frontend:

http://localhost:5173

Backend:

http://localhost:4000

Important: Database configuration, migrations, owner setup, and private storage configuration must be completed before the application can operate correctly.

---

Screenshots

Add actual application screenshots in the following directory:

docs/
└── screenshots/
    ├── dashboard.png
    ├── market-management.png
    ├── tenant-management.png
    ├── rent-collection.png
    ├── receipt-generation.png
    ├── financial-reports.png
    ├── ai-assistant.png
    └── security-audit-logs.png

Display screenshots in this section:

Dashboard

"MRMS Dashboard" (docs/screenshots/dashboard.png)

Market Management

"Market Management" (docs/screenshots/market-management.png)

Tenant Management

"Tenant Management" (docs/screenshots/tenant-management.png)

Rent Collection

"Rent Collection" (docs/screenshots/rent-collection.png)

Receipt Generation

"Receipt Generation" (docs/screenshots/receipt-generation.png)

Financial Reports

"Financial Reports" (docs/screenshots/financial-reports.png)

AI Assistant

"AI Assistant" (docs/screenshots/ai-assistant.png)

Replace these placeholders with genuine screenshots from the delivered application. Remove any image entry for which a screenshot is not available.

---

Development Challenges & Learning Outcomes

Developing MRMS for a real-world client provided practical experience in:

- Understanding real business requirements.
- Designing a full-stack application.
- Building REST APIs.
- Database design and management.
- Implementing authentication and security controls.
- Managing complex rental and payment workflows.
- Handling financial calculations and transaction records.
- Generating PDF documents and receipts.
- Integrating AI functionality into an existing application.
- Debugging and resolving application issues.
- Testing application workflows.
- Delivering software according to client requirements.

---

Future Improvements

Potential areas for future development include:

- Enhanced financial analytics.
- More advanced AI-assisted reporting.
- Automated reminders and notifications.
- Additional backup automation.
- Further security testing and monitoring.
- Expanded business intelligence capabilities.

These are possible future enhancements and are not represented as already completed features.

---

Project Structure

MRMS/
│
├── backend/
│   ├── src/
│   ├── migrations/
│   ├── package.json
│   └── ...
│
├── frontend/
│   ├── src/
│   ├── public/
│   ├── package.json
│   └── ...
│
├── docs/
│   └── screenshots/
│
├── README.md
└── ...

The structure above is a simplified overview. Actual folders may vary.

---

Client Delivery

MRMS was developed as a custom solution for a private client, based on real operational requirements.

The development process involved:

- Requirement understanding.
- Feature planning.
- Frontend and backend development.
- Database integration.
- Business workflow implementation.
- Security-focused development.
- Application refinement.
- Client-oriented delivery.

Project Outcome: A centralized digital platform for managing commercial market rentals, tenants, payments, expenses, and financial records.

---

Developer

Owais Nadeem

Computer Science Student | Cybersecurity Enthusiast | Full-Stack Developer

GitHub: "owais2006-dot-com" (https://github.com/owais2006-dot-com)

LinkedIn: Add your LinkedIn profile URL here.

Areas of Interest:

- Cybersecurity
- Application Security
- Network Security
- Secure Software Development
- Full-Stack Development

---

Security & Privacy Notice

This repository must not contain:

- ".env" files or API credentials.
- Database passwords.
- Private encryption keys.
- Real client database backups.
- Tenant CNIC information.
- Personal phone numbers.
- Private tenant documents.
- Client financial records.

Always use sanitized demo data for public demonstrations.

---

License

This project was developed as a custom client solution.

Unless a separate open-source license is explicitly provided, all rights and permissions remain subject to the applicable client agreement. Do not assume permission to reuse or redistribute private client code or data.

---

<p align="center">
  **Built with dedication, problem-solving, and a focus on real-world requirements.**MRMS — Market Rent Management System

</p>
