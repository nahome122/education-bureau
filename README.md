# Teacher & Staff Management System

**Wachale Woreda Education Bureau** — Secure web-based Teacher & Staff Management System.

---

## Tech Stack

| Layer    | Technology |
|----------|------------|
| Frontend | React 19, Vite, React Router v7, Chart.js, React Hot Toast |
| Backend  | Node.js, Express 4, MySQL 8 (local), Supabase PostgreSQL (deployment), JWT, bcrypt |
| Auth     | JWT (8h expiry) + bcrypt (rounds: 12) |
| Security | Helmet, CORS, Rate Limiting, Input Validation, XSS Protection |

---

## Quick Start

### 1. Start MySQL and set up the database

On Windows, open the XAMPP Control Panel at `C:\xampp\xampp-control.exe` and
click **Start** next to **MySQL**. Wait until it shows as running. If MySQL
does not start, check whether another database service is already using port
3306.

Copy `backend/.env.example` to `backend/.env` and set your local MySQL
credentials. The default XAMPP settings are `localhost:3306`, user `root`, an
empty password, and database `tsms_db`. From the backend directory, create the
schema and seed data:

```powershell
cd backend
npm install
npm run db:setup
```

Teacher records store semester scores. For an existing database, run
`npm run db:migrate-teacher-scores` from `backend/` after reviewing and backing
up the database; fresh databases created from the current schema already
contain these columns. The migration is safe to rerun.

If you changed the MySQL username or password, update `backend/.env` first.
After reviewing the migration for your target database, run
`npm run db:migrate-school-management` from `backend/`. This adds manager
assignment and school-report tables and backfills existing school
manager assignments. The application does not run this migration automatically.
To remove the retired administrative audit table and its stored entries from
an existing database, run `npm run db:remove-audit-logs` from `backend/` after
reviewing and backing up the target database. This operation is destructive
and is not run automatically.
To remove the retired Viewer role from an existing database, run
`npm run db:migrate-remove-viewer` from `backend/`. This deactivates existing
Viewer accounts without deleting accounts or role records; it is not run
automatically.
To enable the employee Transfer Request page's Clear history action, run
`npm run db:migrate-transfer-history-clear` from `backend/` after reviewing
and backing up the target database. This hides existing requests only from
the employee's personal history; Administrator transfer records are retained.
The migration creates a marker table and does not modify transfer records.
To enable the Administrator's All Schools Attendance reports, review and back
up the database, then run `npm run db:migrate-attendance-school` from
`backend/`. This adds a nullable school reference to attendance records and
backfills existing rows from employees' current school assignments where
possible; the previous schema did not preserve historical school assignments.
The migration is not run automatically. Attendance percentages use
`(Present + Late) / (Present + Late + Absent)`; recorded On Leave, Holiday, and
unrecorded teachers are excluded. Missing records are reported separately and
are not counted as absences. The current schema does not track leave approval
separately from the On Leave attendance status, nor does it store a separate
school attendance submission event. Record coverage is therefore inferred from
teacher attendance rows on the selected end date.
The Administrator report endpoint is role-restricted. Existing School Manager
attendance read and marking requests continue to require an active assignment
and are scoped to that school's teacher roster by the backend.

### 2. Start the Backend

```bash
cd backend
npm install
npm run dev
# Runs on http://localhost:5000
```

### 3. Start the Frontend

```bash
cd frontend
npm install
npm run dev
# Runs on http://localhost:5173
```

---

## Deployment

### Supabase and Vercel

The deployed backend uses Supabase PostgreSQL and private Supabase Storage.
The existing application JWT authentication remains in place; Supabase Auth is
not required. Local development continues to use MySQL unless
`SUPABASE_DB_URL` is configured.

1. Positively identify the Supabase project and environment before configuring
   or running any SQL. Test schema changes and migrations only on a confirmed,
   isolated staging project with a verified restorable backup. The candidate
   `nahome-new-app` project has not been verified as staging or production;
   do not assume it is safe to use.
2. Back up the local MySQL database. Copy `backend/.env.example` to
   `backend/.env`, fill in the existing MySQL connection values plus
   `SUPABASE_DB_URL`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY`, then run:

   ```powershell
   cd backend
   npm install
   npm run db:migrate-supabase
   ```

   The migration copies existing application records and private report
   attachments without deleting the MySQL source. It can be rerun to continue
   after a partial failure. Review the copied row counts before switching
   production traffic. Do not perform this data migration against Production
   until the project identity, backup recovery, and a successful staging test
   have been verified and separately authorized.
3. Create a Vercel project for the frontend with **Root Directory** `frontend`,
   **Build Command** `npm run build`, and **Output Directory** `dist`.
   Set `VITE_API_URL` to the backend URL for that same environment, ending in
   `/api`. Set `VITE_SUPABASE_URL` to that environment's Supabase project URL, and
   `VITE_SUPABASE_ANON_KEY` to its public anon/publishable key.
4. Create a second Vercel project for the API with **Root Directory** `backend`.
   Configure `SUPABASE_DB_URL` (Supabase transaction pooler URL),
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`,
   `SUPABASE_REPORT_BUCKET=school-reports`, `DB_POOL_SIZE=2`, and
   `CLIENT_URL` set to the frontend origin for that same environment. Keep
   Production configuration in Production only. Configure Preview only when
   it has a verified, separate staging backend and Supabase project; never
   reuse Production database, storage, or signing-secret settings in Preview.
   Use local Development configuration only for local resources.

Keep the Supabase service-role key and database URL only in backend/Vercel
environment settings. Never put them in `frontend/.env`, `VITE_*` variables, or
source control. Use a unique `JWT_SECRET` of at least 32 characters. The
`SUPABASE_REPORT_BUCKET` is private and enforces a 10 MB file limit; report
files use signed uploads rather than passing through Vercel functions.


---

## Initial Account Security

The local MySQL setup creates the schema and role records but does not seed
system-user accounts. To provision the first Administrator, set
`INITIAL_ADMIN_NAME`, `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_EMAIL`, and a
unique `INITIAL_ADMIN_PASSWORD` in the operator-controlled `backend/.env`, then
run `npm run db:setup` from `backend/`. Use a password with at least 16
characters; do not commit or share the environment file. Subsequent system-user
creation and resets must use the authorized Administrator workflow.

Self-service password recovery is currently unavailable: there is no verified
recovery-email flow or configured mail provider. System users should contact
an Administrator; employees should contact their in-scope School Manager or
an Administrator for temporary credentials, which must be changed at the next
sign-in. An Administrator who is locked out should contact the designated
system owner through a trusted out-of-band channel. Do not share temporary
credentials publicly.

---

## Role Permissions

| Feature | Administrator | School Manager | Att. Officer |
|---------|:---:|:---:|:---:|
| Dashboard | ✅ | ✅ | ✅ |
| User Management | ✅ | ❌ | ❌ |
| Schools | ✅ | ❌ | ❌ |
| Teachers | ✅ | ✅ | ✅ (view) |
| Staff | ✅ | ✅ | ❌ |
| Attendance | ✅ | ✅ | ✅ |
| Departments | ✅ | ❌ | ❌ |
| Positions | ✅ | ❌ | ❌ |
| Reports | ✅ | ✅ | ✅ |
| System Logs | ✅ | ❌ | ❌ |
| System Settings | ✅ | ❌ | ❌ |
| Profile / Change Password | ✅ | ✅ | ✅ |

---

## Database Schema

Core tables: `roles`, `schools`, `departments`, `positions`, `users`, `teachers`,
`staff`, `attendance`, and `login_logs`.

The employee-credentials migration adds `employee_credentials` for individually
hashed teacher/staff passwords, `account_usernames` for case-normalized global
username uniqueness, and `auth_rate_limit_buckets` for shared authentication
throttling across serverless instances. Existing employees require an
authorized credential reset before their first sign-in after the migration.

The school-management migration adds `school_manager_assignments`,
`school_reports`, and `school_report_events`. The retired `audit_logs` table can
be removed from existing databases with `npm run db:remove-audit-logs`; this
permanently deletes its stored entries. Report attachment files are stored
outside the public web root, are limited to PDF/PNG/JPEG up to 10 MB, and require
an authenticated, authorized request to download.

Administrators can clear login and report-review history for an individual
teacher, staff member, or system user; School Managers can clear login history
only for employees in their assigned school. Attendance and submitted report
content are retained.

---

## Environment Variables

### backend/.env

Copy `backend/.env.example` to `backend/.env`; set a unique, strong JWT secret
and the correct database credentials there. The example file contains safe
placeholders.

### frontend/.env

Copy `frontend/.env.example` to `frontend/.env` only if you need to override the
default API URL:

```env
VITE_API_URL=http://localhost:5000/api
```

For Vercel, configure `VITE_API_URL` in the project settings instead of
committing a production `.env` file.

---

## Security Features

- ✅ JWT Authentication (protected routes)
- ✅ bcrypt password hashing (rounds: 12)
- ✅ Individual employee credentials with forced first password change
- ✅ Role-Based Access Control (RBAC)
- ✅ 403 Access Denied page for unauthorized access
- ✅ Login attempt logging (IP, user agent, status)
- ✅ Shared database-backed limits for login, password/username changes,
  employee enrollment/reset, and system-user resets
- ✅ General API rate limit (300/15min)
- ✅ CORS configured
- ✅ Input validation (express-validator)
- ✅ SQL parameterized queries (no injection)
- ✅ No public registration — Admin creates all accounts
