Market Rent Management System (MRMS)

A Secure, AI-Integrated Property & Rental Management Platform

Project Type: Real-World Client Project
Development: Custom Full-Stack Software Solution
Client: Private Client
Status: Successfully Developed and Delivered

---

Project Overview

The Market Rent Management System (MRMS) is a full-stack web application developed as a custom software solution for a real-world private client.

The primary objective of this project was to digitize and streamline commercial market rental operations by replacing traditional manual record-keeping with a centralized, secure, and efficient management platform.

Developed around the client's operational requirements, MRMS provides an integrated environment for managing markets, shops, stalls, tenants, rental agreements, monthly rent collection, payments, expenses, financial records, and reporting.

The platform combines modern web technologies, structured database management, security-focused development practices, and integrated AI functionality to address practical business challenges.

Unlike a demonstration or practice application, MRMS was developed for an actual client, customized according to real business requirements, and successfully delivered.

---

Project Objectives

- Digitize commercial rental and property management operations.
- Centralize tenant, shop, stall, and rental records.
- Simplify monthly rent collection and payment tracking.
- Improve financial transparency and expense monitoring.
- Maintain accurate rental histories and outstanding balances.
- Generate professional receipts and financial reports.
- Protect sensitive business and tenant information.
- Provide an efficient, owner-controlled management environment.

---

Core Features

1. Dashboard & Business Analytics

- Centralized management dashboard.
- Total markets, shops, stalls, and tenant statistics.
- Occupied and vacant property overview.
- Monthly rental collection summaries.
- Outstanding balance indicators.
- Financial performance overview.
- Quick access to essential operations.

2. Market & Property Management

- Multiple market management.
- Market section organization.
- Shop and stall management.
- Bulk unit generation.
- Occupancy and vacancy tracking.
- Advanced search and filtering.
- Individual property records.
- Unit rental history.

3. Tenant Management

- Complete tenant profiles.
- CNIC and contact information management.
- Private document management.
- Multiple property assignments.
- Tenant rental history.
- Payment and outstanding balance tracking.
- Tenant activity records.

4. Rental & Contract Management

- Rental agreement management.
- Contract start and end date tracking.
- Monthly rent configuration.
- Automated rent record generation.
- Prorated rental calculations.
- Rental history management.
- Contract and property assignment tracking.

5. Rent Collection & Payment Processing

- Centralized rent collection workflow.
- Full and partial payment support.
- Multiple payment methods.
- Payment allocation.
- Outstanding rent calculations.
- Previous arrears management.
- Installment arrangements.
- Advance rent credit management.
- Security deposit tracking.
- Complete payment history.

6. Financial Management

- Daily rent collection tracking.
- Monthly and yearly financial summaries.
- Expense management.
- Digital cashbook.
- Cash and bank transaction records.
- Financial reconciliation.
- Income and expense monitoring.
- Owner financial profile.
- Outstanding balance analysis.

7. Integrated AI Assistant

- AI Assistant integrated into the application.
- AI-powered interaction through the existing implemented functionality.
- Integration of AI capabilities into a practical business management workflow.

The AI component represents an existing application integration. It is not presented as a custom-trained machine learning model.

8. Receipt Generation & Sharing

- Automated receipt generation.
- Professional A4 receipt format.
- Thermal receipt support.
- 80mm and 58mm receipt layouts.
- Unique receipt identification.
- Tenant and property details.
- Payment and balance information.
- PDF receipt generation.
- WhatsApp sharing workflow.

9. Reports & Data Management

- Rental collection reports.
- Tenant and property reports.
- Outstanding and overdue reports.
- Expense reports.
- Cashbook reports.
- Financial summaries.
- CSV import and export.
- Backup and recovery capabilities.

10. Rental History & Tracking

- 12-month rental status tracking.
- Paid, partial, late, overdue, and missing payment indicators.
- Monthly rental breakdown.
- Tenant payment history.
- Individual unit rental tracking.
- Historical rental records.

11. Activity Monitoring & Notifications

- Application notifications.
- Payment-related activity updates.
- Audit logs.
- Record activity history.
- Recycle bin functionality.
- Record restoration support.

---

Cybersecurity & Application Security

Security was an important consideration throughout the development process because MRMS handles sensitive tenant information, authentication credentials, private documents, and financial records.

The implemented security mechanisms include:

- Argon2id: Secure password hashing.
- JWT Authentication: Token-based authentication.
- Refresh Token Workflow: Session renewal mechanism.
- CSRF Protection: Protection against cross-site request forgery.
- Parameterized SQL Queries: Reduced SQL injection risk.
- Private Document Storage: Restricted access to sensitive documents.
- Backend Access Controls: Sensitive operations handled by the server.
- Audit Logging: Activity tracking for accountability.
- Single-Owner Access Model: Centralized owner-controlled access.

The application follows a private single-owner architecture without public registration or unnecessary staff-level accounts.

Security mechanisms are implementation details, not a claim of independent security certification or a guarantee that the application is vulnerability-free.

---

Technology Stack

Category| Technologies
Frontend| React 19, TypeScript
Build Tool| Vite
Styling| Tailwind CSS
Data Fetching| TanStack Query
Backend| Node.js, Express.js
Backend Language| TypeScript
Database| PostgreSQL
Database Management| Raw SQL, node-pg-migrate
Database Platform| Supabase PostgreSQL
Document Storage| Supabase Private Storage
Authentication| JWT
Password Security| Argon2id
PDF Generation| Puppeteer
Data Exchange| REST APIs, CSV

---

System Architecture

MRMS follows a modular full-stack architecture that separates the user interface, backend business logic, authentication, database operations, and document management.

flowchart TD
    A[Owner / Super Admin] --> B[React Frontend]
    B --> C[Express REST API]
    C --> D[Authentication & Security]
    C --> E[Business Logic Layer]
    E --> F[PostgreSQL Database]
    E --> G[Private Document Storage]
    E --> H[PDF & Receipt Generation]
    E --> I[AI Assistant Integration]
    F --> J[Reports & Analytics]

Application Workflow

1. The owner accesses the application.
2. The frontend communicates with backend REST APIs.
3. The backend validates requests and authentication.
4. Business logic processes rental, payment, and financial operations.
5. Application data is stored and retrieved from PostgreSQL.
6. Reports, receipts, and updated management information are presented through the interface.

---

Local Development Setup

Prerequisites

- Node.js
- npm
- PostgreSQL
- Git

Clone Repository

git clone https://github.com/owais2006-dot-com/YOUR-REPOSITORY.git
cd YOUR-REPOSITORY

Install Backend Dependencies

npm install --prefix backend

Install Frontend Dependencies

npm install --prefix frontend

Configure Environment Variables

Configure the required backend and frontend environment variables according to the project's configuration.

Example placeholders:

DATABASE_URL=your_database_connection
JWT_SECRET=your_secure_secret
SUPABASE_URL=your_supabase_url
SUPABASE_SERVICE_ROLE_KEY=your_private_service_key

Use the actual variable names required by the application. Never commit real credentials or secret keys.

Run Backend

npm run dev --prefix backend

Run Frontend

Open a separate terminal:

npm run dev --prefix frontend

Access Application

Service| Local URL
Frontend| http://localhost:5173
Backend| http://localhost:4000

Note: Database configuration, migrations, owner initialization, and private storage setup must be completed before running the application.

---

Project Screenshots

Application screenshots can be added to "docs/screenshots/" and displayed here.

Module| Screenshot
Dashboard| "dashboard.png"
Market Management| "market-management.png"
Tenant Management| "tenant-management.png"
Rent Collection| "rent-collection.png"
Receipt Generation| "receipt-generation.png"
Financial Reports| "financial-reports.png"
AI Assistant| "ai-assistant.png"
Security & Audit Logs| "security-audit-logs.png"

---

Real-World Client Delivery

MRMS was developed specifically for a private client to address practical commercial rental management challenges.

The development process included:

- Understanding and analyzing actual client requirements.
- Planning the application structure and workflows.
- Designing the frontend interface.
- Developing backend services and APIs.
- Implementing database operations.
- Integrating rental and financial management modules.
- Implementing security-related mechanisms.
- Integrating the existing AI Assistant functionality.
- Refining application workflows according to business requirements.
- Preparing the completed solution for client delivery.

Outcome: A centralized digital management platform designed to simplify rental operations, improve financial record management, and reduce dependency on manual processes.

---

Key Learning Outcomes

This project provided practical experience in:

- Full-stack application development.
- Real-world software requirement analysis.
- REST API development.
- Database architecture and management.
- Authentication and application security.
- Secure handling of sensitive information.
- Financial transaction workflows.
- PDF generation and document management.
- AI integration.
- Application debugging and testing.
- Client-oriented software development and delivery.

---

Future Development Opportunities

Potential areas for future enhancement include:

- Advanced AI-assisted business analytics.
- Automated rental reminders.
- Enhanced financial intelligence.
- Expanded monitoring and reporting.
- Additional security testing.
- Further backup and recovery automation.

These are potential improvements and are not represented as currently completed features.

---

Developer

Owais Nadeem

Computer Science Student | Cybersecurity Enthusiast | Full-Stack Developer

- GitHub: https://github.com/owais2006-dot-com
- LinkedIn: Add your LinkedIn profile URL

Areas of Interest

- Cybersecurity
- Application Security
- Network Security
- Secure Software Development
- Full-Stack Development

---

Security & Privacy Notice

This project involves sensitive business and tenant information.

The public repository must not contain:

- Environment files or API credentials.
- Database passwords or private keys.
- Real client database backups.
- Tenant CNIC information.
- Personal phone numbers.
- Private tenant documents.
- Confidential financial records.

Only sanitized screenshots and demonstration data should be used in public documentation.

---

License & Usage

MRMS was developed as a custom client project.

The source code and associated materials should be used, modified, or redistributed only with the appropriate authorization from the relevant rights holder and subject to the client agreement.

---

<p align="center">MARKET RENT MANAGEMENT SYSTEM

Built to solve real-world business challenges through secure and practical software development.

Designed • Developed • Delivered

</p>
