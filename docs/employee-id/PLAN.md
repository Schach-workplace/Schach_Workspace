# Employee ID on People profiles and sign-in: analysis and plan

**Date:** 2026-12-18 · **Base:** `connect-2.0-handoff` · **Status:** plan, not started · **Brief:** the developer brief "Employee ID on People profiles and sign-in" (product owner, 2026-12-18)

The goal: an admin uploads the Schach staff Excel file, each employee's ID shows under their name in People, and once activated, employees sign in on web and mobile with company code, Employee ID and password, including staff without a work email.

---

## 1. What the system does today

| Area | Today | File |
|---|---|---|
| People data | A global `User` (name, `email` unique and required, password hash, suspended, session epoch) and a per-company `Membership` (role, department, manager, `Title` = job title, `Active`). No employee ID anywhere. "Departed" is `active = false`; "pending" exists only as a company invitation, keyed by email. | `backend/platform/models.go:20-42`, `backend/migrations/1_initial.up.sql:8-11`, `63_company_invitations` |
| Ownership | Tasks, projects, comments and time entries point to **user IDs** (tasks.owner_id has an FK to `memberships(company_id,user_id)`). Linking an employee ID to an existing membership therefore keeps all history. | `1_initial.up.sql` (tasks) |
| People API | People come from the workspace payload (self/managed scope, readable projects, own departments). Non-admins see everyone's email. Adding a person and importing are leadership-only (`founder/ceo/admin`); there is no HR or IT role. | `workspace.go:145-150`, `organization.go:300`, `permissions.go:21`, `people_presets.go:20` |
| Bulk import | Two CSV strings in JSON (departments, employees: email, department_name, role, title, weekly_capacity), max 200 rows / 256 KiB, preview then apply with a stale-plan check and a retry key, per-company rate limit, `people_imported` audit. Matching is by email only; every new row becomes an email invitation, so it needs a mailer. No xlsx library in Go, web or mobile. | `people_import.go:17-394`, `shared/people/bulkImport.ts`, `frontend/src/components/PeopleBulkImport.tsx` |
| Web sign-in | `POST /auth/login {email,password,code,recoveryCode}`. In-memory limits: 6 per address+email, 40 per address, 10 MFA failures per user; dummy hash for unknown users; error "Email or password is incorrect."; TOTP or recovery code in the same call; refuses accounts without an active membership; the session lists every company with an active membership. The company is chosen per request (`/api/companies/{cid}`) and `access()` rechecks the membership every time. | `auth.go:66-157`, `attempt_limits.go:16-19`, `mfa.go:80` |
| Mobile sign-in | `POST /auth/mobile-login` wraps the same `login` and returns a token; the app stores the server in SecureStore. | `communication_devices.go:232`, `mobile/src/client.ts:66-161`, `mobile/src/app/login.tsx` |
| Recovery | Password reset by email only: 32-byte token, SHA-256 stored, 30-minute TTL, single use, revokes sessions; needs a mailer. Invitations: 14 days, hashed token, accepted by email. | `password_reset.go`, `invitations.go` |
| Company code | `companies.slug` is unique and URL-safe but **editable** in settings, so it is not a stable sign-in code. Not used by any auth path. | `organization.go:16,52,77,106` |
| UI | Web People details title is the name, email below (`Organization.tsx:469-500`), search on name/email/title (`:68`). Mobile shows `title · email` (`PeopleScreen.tsx:42-75`). Web and mobile have separate `Person` types. | `frontend/src/types.ts:41`, `mobile/src/Workspace.tsx:110` |
| Email assumptions | `users.email NOT NULL UNIQUE`; `validEmail` in add person, import and invitations; login checks `hasPendingInvitation(email)`; TOTP label and CLI recovery use email; about 45 `.Email` uses across invitations, import, onboarding, auth, organization and reset. | grep `\.Email` |

### What the staff files show (counts only, no personal data copied)

- `staff_list (37).xlsx`: one sheet, header row 1: `Sr No, ID, Name, Employee Father/Husband, Department, Division, Designation`; **159 rows, 159 unique IDs**, no blanks, all stored as text, all shaped `AAA-A/9999/9999`, **47 with zero-padded segments**, none with surrounding spaces; 19 departments, 35 designations; no duplicate names in this file.
- `staff_list_Mail Id (4).xlsx`: 121 rows with `Personal Email, Location, Employee Reporting Branch, Company Email, Company Number, Remarks` as extra columns. **Company Email is filled for 62 people but has only 47 distinct addresses: several people share a mailbox**, so a company email cannot be anyone's sign-in identity. The two files do not match: 17 IDs only in the email file, 55 roster IDs not in it.
- The `Employee Father/Husband` column is family data: never read, stored or logged.

### Gaps the brief creates

1. No place to store an employee ID, and nothing company-scoped that can be reserved before a person has an account.
2. `users.email` is required and unique, and GORM writes `""` for an empty string, so email-free accounts need a nullable email column and a pass over every email-assuming path.
3. No way to show "pending activation" people in People (only email invitations exist).
4. No xlsx parsing anywhere.
5. Sign-in, limits and errors are keyed by email; there is no stable company code.
6. Recovery is email-only; staff without a mailbox need an HR/IT path.
7. No HR or IT role: only leadership can manage people.

---

## 2. Design

### 2.1 Data model (one migration, mirrored in `encore/api/migrations`)

- **`employee_ids`** (the registry): `id`, `company_id`, `display_value` (as imported, trimmed), `normalized` (trimmed, Unicode NFKC, case-folded; punctuation and leading zeros kept, so `ABC-D/0012/2024` and `abc-d/0012/2024` are the same and `…/12/…` is not), `user_id` (nullable until linked), `state` (`reserved` → `active` → `released`), `name`, `department_id`, `title` (from the roster, for review before activation), `source` (`import:<id>` or `manual`), timestamps, `version`. **Unique `(company_id, normalized)`**; a partial unique index on `(company_id, user_id) WHERE state <> 'released'` so one person holds one live ID per company. The same ID may exist in another company.
- **`employee_activations`**: `id`, `company_id`, `employee_id_id`, `purpose` (`activate` or `reset`), `code_hash` (SHA-256), `link_token_hash`, `issued_by`, `identity_checked_by`, `identity_method` (short enum, no document numbers), `expires_at`, `used_at`, `revoked_at`, `attempts`. At most one open credential per employee ID and purpose.
- **`companies.sign_in_code`**: unique, set once by a platform admin (for Schach, for example `schach`), changes audited; kept separate from the editable `slug`.
- **`users.email` becomes nullable** (`NOT NULL` dropped, unique kept: PostgreSQL allows many NULLs). In Go, `Email` becomes a pointer or gets a custom type so an absent email is stored as NULL, never `""`.
- `Membership` is unchanged: roles, departments and task ownership keep using `user_id`.
- Departure (`active = false`) sets the ID to `released` for sign-in purposes while keeping the row for history; rejoining relinks it.

### 2.2 People API and display

- `Person` gains `employeeId` (the display value), filled **only** for People admins and for the person themselves; everyone else gets nothing (the API enforces it, not the UI).
- Admin search matches the normalized ID as well as name/email/title.
- People admins get a "Pending activation" list (reserved IDs without a user) with roster name, department, title, import date and activation status (none / code issued / expired), and actions: issue code, revoke, link to existing account, release.
- Web: the ID under the name in the details modal (`Organization.tsx`), a search hint, the pending list next to invitations. Mobile: the same in `PeopleScreen.tsx`. A shared formatter in `shared/people`.

### 2.3 Excel import

- **Server-side parsing in Go** (one implementation for web and any later client): add `github.com/xuri/excelize/v2` (BSD-3). Guards: upload ≤ 1 MiB, first sheet only, ≤ 500 rows, ≤ 40 columns, zip entries and total uncompressed size capped, formulas read as cached values only, every cell read as text so `0012` stays `0012`.
- Header mapping by name, case-insensitive: `ID` → employee ID, `Name` → display name, `Department` → department, `Designation` → job title. `Sr No` is ignored; **`Employee Father/Husband` is dropped at parse time**; `Division` is ignored until decided (open question 2). Email columns are not used to create identities (shared mailboxes).
- The existing preview/apply flow, stale-plan key, retry key, rate limit and audit are reused. CSV keeps working unchanged; the request carries either the two CSV strings or one xlsx file (multipart or base64 in JSON, decided in phase 3).
- Row results: `new` (will reserve), `linked` (ID already stored for this person: no change), `update` (roster name/department/title changed), `duplicate_in_file`, `duplicate_in_company` (ID held by someone else), `match_needed` (a member with the same name exists: the admin must confirm or skip; names never link on their own), `unknown_department` (offer to create, as the department CSV does today), `invalid_id`.
- Apply: new rows become `reserved` IDs with role `member` by default; confirmed links attach the ID to the existing membership and keep its role, account, password, MFA and tasks. Re-uploading the same file changes nothing (idempotent by normalized ID).

### 2.4 Activation (staff without email)

- An authorized admin (leadership now; an "HR/IT" permission preset if approved, open question 1) confirms the person's identity in person or by phone, records how, and issues a credential: a **10-character one-time code** (letters and digits without look-alikes, about 50 bits) shown once, and optionally a link with a 32-byte token. It expires after 72 hours (configurable), can be revoked, is single-use, and allows 5 wrong tries before it dies. Issuing, revoking and use are audited (never the code).
- `POST /auth/activate {companyCode, employeeId, code | token, password}`: one transaction locks the employee ID row, checks the credential (constant-time), creates the user without email (or reuses the linked one), sets the password (existing strength rules), activates the membership with the reserved role, department and title, marks the ID `active`, consumes the credential, revokes other open credentials, and audits. The employee is then sent to sign in; MFA enrolment works as today.
- **Recovery without a mailbox:** the same table with `purpose = reset`: HR/IT checks identity and issues a reset code; using it sets a new password and revokes all sessions. MFA stays; lost MFA uses recovery codes or the existing admin path. Email reset keeps working for people with an email.

### 2.5 Sign-in

- `POST /auth/login` and `/auth/mobile-login` accept **either** `{email,…}` (unchanged) **or** `{companyCode, employeeId, password, code?, recoveryCode?}`. Existing clients keep working.
- Employee ID path: resolve the company by `sign_in_code`, then the ID by `(company, normalized)` with `state = active`, then the user; require an active membership **in that company**; then the same password, MFA and session code. The response adds `companyId`, and both clients open that company.
- Limits: the current per-address limits stay, plus a per-(address, company, normalized ID) pair limit, and a **per-account limit shared by both methods** once the user is known. One generic error for every failure: "The sign-in details are incorrect." (the email path keeps its current text for compatibility). Unknown IDs get the dummy hash, as unknown emails do.
- Web: a "Sign in with Employee ID" option on the login screen with a Company code field; a Schach link (`/#/sign-in?company=schach`) or `VITE_DEFAULT_COMPANY_CODE` fills and hides it. `shared/auth/workspaceLink.ts` learns the `sign-in` and `activate` links. Mobile: the same option in `app/login.tsx`, with a default company code from the build config.
- A departed employee (membership inactive or ID released) cannot sign in by ID to that company; their sessions are already revoked on departure.

### 2.6 Email-free accounts: paths to update

- `person()` and every Person view: no email → show nothing.
- `hasPendingInvitation`, `myInvitations`: skip users without email.
- Notifications and digests by email: skip users without email (in-app and push still work).
- TOTP label: use `employee ID · company name` when there is no email.
- CLI `ResetPassword`/`RecoverAccount`: also accept `--company --employee-id`.
- Audit and display use the name, as today.
- Add person (`organization.go:300`): email optional when an employee ID is given.

---

## 3. Plan

Each phase ends with tests that fail without its change, a review, and green suites (Go on SQLite and PostgreSQL, the revocation matrix, web and mobile).

| Phase | Work | Size |
|---|---|---|
| 0. Decisions | The open questions below, the Schach company code, the code TTL. | — |
| 1. Data model | Migration: `employee_ids`, `employee_activations`, `companies.sign_in_code`, nullable `users.email`, indexes; Go models; `Email` pointer pass; migration tests on PostgreSQL. | 2–3 days |
| 2. Display and search | `employeeId` in Person with visibility rules; admin search; web and mobile details; pending list; revocation-matrix columns. | 2 days |
| 3. Excel import | excelize with guards; header mapping; new row results; admin-confirmed links; idempotent apply; web import UI accepts `.xlsx`; the 159-row file as a test fixture with **made-up names and IDs of the same shape** (real staff data stays out of the repo). | 3 days |
| 4. Activation and recovery | Issue/revoke/consume codes; activation endpoint; HR/IT reset; audit; email-free account paths (2.6). | 3–4 days |
| 5. Sign-in | Login by company code + ID on both endpoints; shared limits; generic error; `companyId` in the answer; web and mobile screens; links. | 2–3 days |
| 6. Acceptance | The five acceptance criteria below as automated tests plus a manual run on web and phones; docs (`PEOPLE_ADMINISTRATION.md`, runbook for HR/IT). | 2 days |

About 2.5–3 weeks for one developer. Phases 2 and 3 can run in parallel after phase 1.

### Acceptance tests (from the brief)

1. The 159-row workbook previews; details show the exact name and ID, punctuation and leading zeros intact.
2. Re-importing creates nothing; duplicates within Schach and uncertain matches are reported; the same ID in another company works.
3. An existing employee signs in by ID with their current password and MFA; a new employee without email activates once and then signs in by ID on web and mobile.
4. An expired or reused code, a wrong company code and an inactive membership all fail; email sign-in and email reset still work.
5. An activated member creates a task and receives one from an authorized lead; linking an ID to an existing account keeps its tasks and permissions.

### Security checks

Codes and tokens stored as hashes only; constant-time comparison; generic errors and dummy hashing so IDs cannot be enumerated; limits shared across both sign-in methods; membership rechecked before a session is issued and on every request (already the case); every admin action audited without secrets; family data never parsed into storage; the upload parser bounded against zip bombs.

---

## 4. Open questions for the product owner

1. **Who may issue activation and reset codes?** Today only founder/CEO/admin manage people. Add an "HR/IT" permission preset, or keep it to leadership?
2. **Division column:** ignore it, or store it (as a second department level or a profile field)?
3. **Schach company code:** which value (for example `schach`), and should the Schach sign-in link hide the field?
4. **Activation code:** 72-hour life and 5 tries: acceptable? Code only, or code plus a link (a link needs a channel to send it, such as SMS or printed slip)?
5. **Shared company mailboxes:** staff who share a mailbox sign in by Employee ID only; no email is attached to their account. Agreed?
6. **Personal emails** in the email workbook: not imported (privacy). Agreed?
7. **MFA:** optional for ID sign-in, as for email today, or required for some roles?
8. **Branch:** build on `connect-2.0-handoff` after the Connect merge (the migration then follows Connect's last number), as the brief says?
