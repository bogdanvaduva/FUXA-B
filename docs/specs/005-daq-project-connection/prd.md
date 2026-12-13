# PRD 005: DAQ storage on the project's connection

| | |
|---|---|
| Status | Approved 2026-12-13 as proposed (open question 1: the local SQLite store), blanket approval of the next phases |
| Requested by | Project owner, 2026-12-13 |

## 1. Problem

When the project is stored in PostgreSQL, recording the history (DAQ) in the same database means typing the
connection a second time in **Settings → DAQ storage**: URL, database, schema, user name and password. The two
connections must then be kept in step by hand. After a project storage switch, the history keeps going to the old
database until someone edits the DAQ settings too.

## 2. Goal

With one choice, **Use the project's connection**, the history is recorded in the database and schema that hold the
project. Only the table name is left to choose.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | With DAQ type PostgreSQL, the DAQ storage settings offer **Use the project's connection**. It can be chosen only while the project storage is PostgreSQL. |
| FR-2 | With it on, the settings show only **Table name**. The URL, database, schema, user name and password fields are hidden and are not used. |
| FR-3 | With it on, the history is written to and read from the project storage's server, database and schema, with its login. |
| FR-4 | With it on, the history follows the project storage: after a switch to another PostgreSQL database or schema, the history is recorded there from the next start of recording, without editing the DAQ settings. |
| FR-5 | When the project storage stops being PostgreSQL (switch to SQLite) while the option is on, the history is recorded in the local default store (SQLite), and the DAQ settings show why. |
| FR-6 | A table name that is one of the project's own tables (views, devices, users, ...) is refused, so the history can't overwrite the project. |
| FR-7 | With it off, the DAQ storage works as today. Existing settings are unchanged. |
| FR-8 | The read-only history login (DAQ reader), when set, still applies to the history queries. |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1) | **Given** the project storage is SQLite. **When** the DAQ settings are opened. **Then** **Use the project's connection** can't be chosen, and the reason is shown. |
| AC-2 (FR-2) | **Given** the project storage is PostgreSQL. **When** the option is turned on. **Then** only the table name is shown, and saving keeps no DAQ connection of its own. |
| AC-3 (FR-3) | **Given** the option is on, with table `data`. **When** a tag is recorded. **Then** its values are in table `data` of the project's schema, and the history chart shows them. |
| AC-4 (FR-4) | **Given** the option is on. **When** the project storage is switched to another schema. **Then** the next values are recorded in that schema. |
| AC-5 (FR-5) | **Given** the option is on. **When** the project storage is switched to SQLite. **Then** values are recorded in the local SQLite DAQ store, and the settings show why. |
| AC-6 (FR-6) | **Given** the option is on. **When** the table name `views` is saved. **Then** it is refused with a message. |
| AC-7 (FR-7) | **Given** existing DAQ settings with their own PostgreSQL connection. **When** the server starts. **Then** the history is recorded as before. |
| AC-8 (regression) | The suites pass. |

## 5. Non-goals

* Moving the history recorded before a switch to the new database.
* The project's connection for the other DAQ types (InfluxDB, QuestDB, TDengine).
* A DAQ login different from the project's while using the project's connection (use the own connection for that).

## 6. Open questions

1. FR-5: when the project storage becomes SQLite, should the history go to the local SQLite store (proposed, nothing
   is lost) or stop with an error?
