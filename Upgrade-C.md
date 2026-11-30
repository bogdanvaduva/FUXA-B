# Proposal: Multi-Project Support in FUXA-B — Revised (short-time scope)

> **Revision note.** The first version of this plan added a `projects` table and a `project_id`
> column to every project table, then threaded a `projectId` through storage, project manager,
> API and client. That is a multi-week refactor and we do not have that time this week.
>
> This revision delivers multi-project support **on top of what Upgrade-A already built** (pluggable
> project storage, marker file, live storage switch with reload). **One project = one store**: its
> own SQLite file or its own PostgreSQL schema. The table layout does not change, and neither does
> any code that reads the project. The full `project_id` design is kept in section 7 as Phase 2.

---

## 1. What we already have (Upgrade-A)

| Piece | Where | What it gives us |
|-------|-------|------------------|
| Pluggable backend (SQLite / PostgreSQL) | `server/runtime/project/storage/` | One interface (`init`, `close`, `exportTables`, `importTables`, `describe`, …) for every store |
| PostgreSQL `schema` option | `storage/postgres/index.js` (`settings.storage.postgres.schema`) | Several isolated projects in one database **already work**, one schema each |
| Marker file `<workDir>/prjstorage.json` | `prjstorage.js` `_readMarker` / `_writeMarker` | Records the store that holds the active project. This is our "active project" |
| Live switch, `copy` or `use` mode | `prjstorage.switchTo(settings, { use })` | `use` opens the project already in the target store; `copy` copies the current project there (with backup) |
| Switch API + full reload | `POST /api/project-storage/switch` → `runtime.restart(true)` | Clears the in-memory project and reloads it. This replaces the `resetData()` from the first plan |
| Settings UI for storage | `client/src/app/editor/app-settings/app-settings.component.ts` | Has the test, switch and use buttons and the messages |
| Per-project security | `devicesSecurity` lives in each store | Device credentials stay with their project without extra work |

**What is missing:** the SQLite file name is hard-coded (`project.fuxap.db`); `switchTo` refuses a switch
between two stores of the **same** type; nothing lists the projects; and the UI only works in
"storage" terms.

---

## 2. Scope for this week

**In scope**

1. Several projects per FUXA instance, one active at a time for the whole server.
2. List, create (empty or as a copy of the current one) and open projects.
3. Works on SQLite (one file per project) and PostgreSQL (one schema per project).
4. Existing installs keep working: `project.fuxap.db` / the configured schema appears as the first project.

**Out of scope (Phase 2, section 7)**

- Rename and delete from the UI. Until then, delete or rename the file or schema by hand.
- Two projects open at the same time, or different projects per user or session.
- `?projectId=` in URLs, and the `/api/projects/:id/...` data routes.
- The `projects` table and `project_id` columns.
- Per-project DAQ history. History stays shared, which is safe because tag ids are UUIDs.

---

## 3. Design

### 3.1 Project identity

| Backend | Project store | Project id (`name`) |
|---------|---------------|---------------------|
| SQLite | `<workDir>/project.fuxap.db` (existing), `<workDir>/project.<name>.fuxap.db` (new) | `default` for the existing file, otherwise `<name>` |
| PostgreSQL | schema `settings.storage.postgres.schema` (existing), schema `fuxa_<name>` (new) | `default` for the configured schema, otherwise `<name>` |

`name` must match `^[A-Za-z0-9_]{1,40}$`. It is the same rule as the PostgreSQL schema check that already
exists, so the name is safe both as a file name and as a schema name. The display name is the
`general.projectName` row (written on create), with `name` as the fallback.

The **active project** is the store the marker records. No new state is needed. `prjstorage.json`
already says which file or schema is live. We add a `project: <name>` field to it for display.

### 3.2 Server changes

1. **SQLite file from settings.** In `storage/sqlite/index.js`, `_bind()` and `describe()` use
   `settings.storage.sqlite.file || 'project.fuxap.db'` instead of the literal. In `prjstorage._sameStore`, compare
   `file` for SQLite as well. (Today every SQLite store is "the same".)
2. **Same-type switch in `prjstorage.switchTo`.** Backends are singletons with one connection, so when
   `target === backend` and the store differs:
   - `copy` mode: `exportTables()` from the current store into memory first.
   - `close()` the current store, then `init()` the target and `importTables(data, { backup: true })` when copying.
   - If `init` or the import fails, re-`init` the previous settings and rethrow. The marker stays unchanged.
   - Keep refusing a switch when `_sameStore` is true (already the active project).
3. **New module `server/api/projects/index.js`.** It is mounted like `project-storage`, admin-only (`checkAdmin`), and reuses its
   `switching` lock and `persistStorage`:
   - `GET /api/projects`: `{ active, projects: [{ name, title, store }] }`.
     SQLite: glob `project.fuxap.db` + `project.*.fuxap.db`, excluding `*.backup-*`.
     PostgreSQL: query `information_schema.tables` for schemas that have a `general` table, excluding `prjstorage_backup_*`.
     `title` comes from each store's `general.projectName` when it is cheap to read, otherwise the `name`.
   - `POST /api/projects { name, title, mode: 'empty' | 'copy' }` creates the store. `empty` switches with `use: false`
     on an empty store, then runs `setDefault()` and writes `projectName`. `copy` copies the current project. The new project becomes active.
   - `POST /api/projects/:name/open` runs `switchTo(..., { use: true })`, `persistStorage`, then `runtime.restart(true)`.
     All of this already happens in `/api/project-storage/switch`. Factor it into one shared helper.
4. **Startup.** No change. `prjstorage.init` reads `settings.storage` (now including `sqlite.file` / `schema`),
   so the last opened project comes back after a restart.

### 3.3 Client changes

1. Add `getProjects()`, `createProject()` and `openProject()` to `ResWebApiService` (plain `HttpClient`, like
   `app-settings` does today). `ResDemoService` returns a single `default` project.
2. Add a **Projects** dialog that opens from the editor header menu, next to *Open project* / *Save project as*
   in `header.component.ts`. It has a list with the active project marked, *Open*, and *New* (name, title,
   empty or copy current).
3. After *Open* or *New* succeeds, call `projectService.reload()`. That is the same path the client already takes after a storage switch.
   Other connected clients receive the normal project-changed reload from `runtime.restart`.
4. Add i18n keys to `en.json` only. Other languages fall back to English.

---

## 4. Work plan

| # | Task | Files | Est. |
|---|------|-------|------|
| 1 | SQLite file from `settings.storage.sqlite.file`; `_sameStore` compares files | `storage/sqlite/index.js`, `prjstorage.js` | 0.25 d |
| 2 | Same-type `switchTo` (export, close, init, import, rollback) | `prjstorage.js` | 0.5 d |
| 3 | `/api/projects` list/create/open; shared switch helper with `project-storage` | `server/api/projects/`, `server/api/project-storage/`, `server/api/index.js` | 0.5 d |
| 4 | Tests: same-type switch both backends, rollback on failure, list excludes backups | `server/test/storage/` (extend `projectStorageSwitch.test.js`) | 0.5 d |
| 5 | Client API, Projects dialog, header menu entry, i18n | `client/src/app/_services/`, `client/src/app/header/`, `assets/i18n/en.json` | 0.75 d |
| 6 | Manual check on SQLite and PostgreSQL; update `interface.md` and the docs page | `storage/interface.md`, `docs/` | 0.25 d |
| | **Total** | | **~2.75 d** |

If time runs short, **drop task 5**. Tasks 1–4 are useful on their own: projects can be created and opened through
the API (`curl`) or by editing `settings.storage.sqlite.file` / `schema`. The UI can follow next week.

---

## 5. Risks

| Risk | Mitigation |
|------|------------|
| A failed same-type switch leaves the server with no open store | Reopen the previous settings in the `catch` and cover it with a test (task 4). The marker is written only after success. |
| The switch interrupts running clients and drivers | It is the same `runtime.restart(true)` the storage switch already uses. Only admins can trigger it, and the UI asks for confirmation. |
| Shared DAQ, alarm and history data across projects | Tag and alarm ids are UUIDs, so there are no collisions. Leftover history from another project is reachable only by id. Per-project history is Phase 2. |
| `copy` of a large project held in memory | This is already the case for the cross-type switch. Projects are a few MB at most. |

---

## 6. Default and backward compatibility

- No settings change, so the server behaves exactly as today: `project.fuxap.db` or the configured schema is the `default` project.
- `prjstorage.json` gains an optional `project` field. Older markers without it are read as `default`.
- `/api/project` and `/api/project-storage/*` are unchanged.

---

## 7. Phase 2 (later): full multi-project model

Keep this from the original proposal for when we have the time. Each item builds on Phase 1 instead of replacing it:

1. **Rename and delete** projects: rename the file or `ALTER SCHEMA … RENAME`, and delete with a backup first.
2. **Explicit project scope per request**: `resolveProjectId(req)` (`?projectId=` / `:projectId`, falling back to the active
   project), plus `…/editor?projectId=3`, `…/view?projectId=3&viewName=main`. This needs several stores open
   at once, so the backends must stop being singletons (one instance per store) and the project manager must hold one in-memory `data` per project.
3. **Single-store model (optional)**: a `projects` table plus `project_id` on every scoped table (`general`, `views`, `devices`,
   `devicesSecurity`, `texts`, `alarms`, `recipes`, `notifications`, `scripts`, `reports`, `locations`, `arMarkers`), with a backfill to a
   default project and indexes. Do this only if one store per project becomes a problem (for example, cross-project queries
   in the Repeater "FUXA Project DB").
4. **Per-user projects** and permissions (ties in with Upgrade-B / OIDC roles).
5. **Per-project DAQ history** (a table prefix or a separate DAQ store per project).
6. **View folders** (`views.parent_id`). This is independent of multi-project work.
