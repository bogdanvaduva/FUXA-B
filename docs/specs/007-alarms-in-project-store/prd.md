# PRD 007: Alarm state and history in the projects database

| | |
|---|---|
| Status | Approved 2026-12-13 as proposed (open questions 1–3 with the proposed behaviour). Decisions taken by the project owner 2026-12-13: always in the projects database (both storage types), per project; the existing local alarm file is copied once and kept. |
| Requested by | Project owner, 2026-12-13 |

## 1. Problem

The alarm **definitions** are saved with the project, in the projects database chosen by
`settings.storage.type` (the SQLite file `project.fuxap.db` by default, or a PostgreSQL schema).
The alarm **state and history**, however, are always kept in a separate local SQLite file,
`alarms.fuxap.db`, in the server's working directory:

* A server whose project is in PostgreSQL still archives its alarm history in a local file. The
  history does not follow the project: switching the project storage to another database leaves
  the alarm history behind in the old file, and a second server on the same PostgreSQL store
  shows its own, different alarm history.
* The local file is not separated by project. After switching to another project of the same
  store, the new project inherits the previous project's alarm history, and clearing the history
  of one project clears it for all of them.
* Backing up or moving a project (copying its database, switching storage, high-availability
  takeover) does not carry the alarm state and history, even though the definitions move.

## 2. Goal

The current alarm state and the alarm history are stored in the projects database, with the
project they belong to, in both storage types. No separate alarm database file is used any more.
The alarm history already recorded in `alarms.fuxap.db` is carried over once, so nothing is lost.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | The current alarm state and the alarm history are stored in the projects database selected by `settings.storage.type`: in the SQLite project file for the SQLite storage, and in the configured schema for PostgreSQL. No `alarms.fuxap.db` file is created or read for storing, once the move has happened (FR-3). There is no new setting: the project storage choice alone decides. |
| FR-2 | Alarm state and history belong to their project, like the alarm definitions. The alarms of the running (open) project are evaluated, shown and stored under that project; switching the project shows the other project's own state and history, and neither leaks into the other. |
| FR-3 | On the first start with the new storage, the state and history of an existing `alarms.fuxap.db` are copied into the projects database, under the project that is running at that start. The old file is left untouched. The copy happens only once: a later start never copies again, so clearing the history in the new store stays cleared. |
| FR-4 | A project storage switch (SQLite ↔ PostgreSQL, live or by editing the settings) carries the alarm state and history together with the project, like the definitions. |
| FR-5 | Deleting a project also deletes its alarm state and history. |
| FR-6 | Clearing the current alarms, clearing the alarm history and the automatic history cleanup (`settings.alarms.retention`) act only on the running project's rows. |
| FR-7 | Everything else about alarms works as today: evaluation (levels, delays, actions), acknowledgement with its permissions, the REST API, and the script, Node-RED and report access to the current alarms and history. On a standby server of a high-availability pair nothing is written, as today. |
| FR-8 | The startup log names the projects database as the alarm store instead of a separate file, so an operator can see where the alarm state and history live. |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1) | **Given** a PostgreSQL project storage. **When** the server starts and an alarm activates. **Then** the log names the PostgreSQL store, the state and history rows are in its schema, and no `alarms.fuxa.db` file is created. |
| AC-2 (FR-1) | **Given** the default SQLite project storage. **When** an alarm activates. **Then** its state and history are in `project.fuxap.db`, and no separate alarm file is used. |
| AC-3 (FR-2) | **Given** projects A and B with an alarm of the same name. **When** the project is switched from A to B. **Then** B's history view shows only B's past alarms, and clearing B's history leaves A's untouched. |
| AC-4 (FR-3) | **Given** an existing `alarms.fuxap.db` with state and history, and a server updated to the new storage. **When** it starts for the first time. **Then** the state and history are in the projects database under the running project, the old file is unchanged, and the alarm history view shows the carried-over rows. |
| AC-5 (FR-3) | **Given** the copy of AC-4 done and the history then cleared. **When** the server restarts. **Then** the history stays empty (the old file is not copied again). |
| AC-6 (FR-4) | **Given** alarm state and history in the SQLite projects database. **When** the project storage is switched to PostgreSQL. **Then** state and history are present in PostgreSQL with the project, and the history view is unchanged. |
| AC-7 (FR-5, FR-6) | **Given** a project with alarm history. **When** the project is deleted. **Then** its alarm state and history are gone; **when** only the history is cleared by the retention cleanup, **then** only the running project's old rows are removed. |
| AC-8 (FR-7) | **Given** the new storage. **When** an alarm is acknowledged (permitted and not permitted user), an alarm action runs, and a script or report reads the history. **Then** the behaviour is the same as with the local file. |
| AC-9 (regression) | The suites pass. |

## 5. Non-goals

* The alarm definitions: they are already in the projects database and do not change.
* Alarms of the additional running projects (`runtimeProjects`): as today, only the open
  project's alarms are evaluated; the other projects keep their stored state and history
  untouched until they become the open project.
* The other separate stores (users, recipe instances, DAQ, scheduler): unchanged by this spec.
* Two servers actively evaluating the same project at the same time: the high-availability lease
  remains the guard, as today.
* Any new setting or editor change: `settings.storage.type` alone decides where alarms live.

## 6. Open questions

1. **Copying a project to a new project name** (same store): should the new project inherit the
   source project's alarm state and history, or start with the current state and an empty
   history? Proposed: a storage switch of the same project always carries everything (FR-4);
   a copy to a *new* project carries the current state but starts with an empty history, since
   the history describes events of the source project. To be confirmed at approval.
2. **If the one-time copy of FR-3 fails** (for example the new database is unreachable): proposed
   behaviour is to log the error and start with the (still empty) new store, leaving the old file
   untouched and retrying the copy on the next start — the copy flag is recorded only on success,
   so nothing is lost and a cleared history is never resurrected. Alternative: refuse to start.
3. **Very large existing histories**: proposed to copy everything and let the existing retention
   cleanup remove what is too old, rather than truncating during the copy.
