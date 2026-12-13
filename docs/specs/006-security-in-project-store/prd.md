# PRD 006: Security settings stored with the users

| | |
|---|---|
| Status | Approved 2026-12-13 as proposed (open questions: the secret in the database is accepted; OIDC stays per server), blanket approval of the next phases |
| Requested by | Project owner, 2026-12-13 |

## 1. Problem

With the project storage in PostgreSQL, the users and roles are stored in the database, but the security settings
(authentication on or off, its options and the secret that signs the sessions) are stored in each server's local
settings file. A server switched to a database that already has users and security keeps its own local security:
it can run with authentication off on a database whose project requires it. Each server must also be configured
by hand to match the others, and a session opened on one server is not valid on another server of the same database.

A browser that isn't signed in, opening a project that only signed-in users may see, shows "You have no access to
the running project" with no way to sign in from there.

## 2. Goal

The security settings go with the users. A server that uses a database's users also uses that database's security
settings, and every server of the database applies the same ones. A browser refused a project because it isn't
signed in can sign in from the message.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | The security settings are stored in the same store as the users: in the database when the users are in PostgreSQL, locally with the local (SQLite) users. These settings are: authentication on or off, authentication for the editor only, user roles, session duration, refresh cookies and their duration, and the session signing secret. |
| FR-2 | After a switch to a database that already has security settings, the server applies them. Its local ones are not copied over them. |
| FR-3 | After a switch to a database that has users but no security settings, the server's current security settings are stored there once. |
| FR-4 | A change of the security settings in **Settings** is saved in the store of the users and applies to every server using that store, without a restart. |
| FR-5 | The signed-in users must sign in again when the authentication is turned on, its secret changes, or the store changes (as in the fix of 2026-12-13). |
| FR-6 | A session opened on one server is valid on the other servers using the same store (same secret). |
| FR-7 | The secret is never sent to the browsers. |
| FR-8 | Settings that are about one server stay local: request rate limits, Node-RED, HTTPS, and the server's single sign-on (OIDC) configuration. |
| FR-9 | When authentication is on and a browser that isn't signed in is refused the running project, the message offers **Sign in**. After signing in with an account that may access the project, the live values are shown without reloading the page. |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1, FR-2) | **Given** database D with users and authentication on, and server S with authentication off. **When** S switches to D. **Then** S requires sign-in with D's users. |
| AC-2 (FR-3) | **Given** database D with users and no security settings, and S with authentication on. **When** S switches to D. **Then** D gets S's security settings, and S still requires sign-in. |
| AC-3 (FR-4) | **Given** servers A and B on D. **When** an administrator changes the session duration on A. **Then** B uses the new duration without a restart. |
| AC-4 (FR-5) | **Given** a signed-in user. **When** an administrator changes the secret. **Then** the user is asked to sign in again. |
| AC-5 (FR-6) | **Given** A and B on D. **When** a user signs in on A. **Then** the same session is accepted by B. |
| AC-6 (FR-7) | **Given** any browser. **When** it reads the settings. **Then** the secret is not in the answer. |
| AC-7 (FR-8) | **Given** A and B on D with different rate limits. **When** both run. **Then** each keeps its own limits. |
| AC-8 (FR-1) | **Given** local (SQLite) users. **When** the server starts. **Then** the security settings work as today. |
| AC-9 (FR-9) | **Given** authentication on, and a project only signed-in users may access. **When** a browser that isn't signed in opens the views. **Then** the message offers **Sign in**, and after signing in the live values are shown. |
| AC-10 (regression) | The suites pass. |

## 5. Non-goals

* Storing the other application settings (SMTP, DAQ, alarms, logs) in the database.
* Different security settings per project of one store: they are per store, like the users.

## 6. Open questions

1. The secret stored in the database can be read by anyone with access to the users table. Anyone with that access
   could already change the users' passwords, so this is proposed as acceptable. Agreed?
2. FR-8: should the single sign-on (OIDC) configuration go to the database too? Proposed: no, because each server
   has its own callback address.
