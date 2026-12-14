# PRD 018: Installed plugins recorded in the project store

| | |
|---|---|
| Status | Approved 2026-12-14 with the proposed behaviour for open questions 1–7. |
| Requested by | Project owner, 2026-12-14 |
| Related | [Project storage schema](../../storage-schema.md), spec 004 (high availability, several servers on one PostgreSQL store) |

## 1. Problem

Plugins (device drivers such as OPC UA, Modbus, S7, BACnet; ODBC; Node-RED; chart/report
packages; custom npm packages) are installed per server through **Settings → Plugins**. The list of
what is installed exists only on that server's disk: the server finds it by scanning its local
package folder (`_pkg`). The project store doesn't record it.

So when a project store is opened by another server, nothing tells that server which plugins the
project needs. This happens when the SQLite project file is copied to a new machine, when a second
or standby server joins a PostgreSQL store, or when a server is rebuilt. The devices of a missing
driver fail to connect until an administrator finds out which plugins to install, installs them by
hand and restarts.

## 2. Goal

The project store records which plugins are installed, with their versions. A server that starts on
that store installs the recorded plugins it is missing, **before** devices, scripts and the other
runtime parts start. A project then moves to another server with its plugins, with no manual step.

## 3. Functional requirements

| ID | Requirement |
|---|---|
| FR-1 | **Recording.** When an administrator installs or removes a plugin in **Settings → Plugins**, the project store's list is updated: plugin name, installed version, and what the plugin is (known driver/service or custom package). |
| FR-2 | **First start of an existing installation.** When the store has no list yet, the server records the plugins installed on it (the ones Settings → Plugins lists as installed through it), so existing installations don't start with an empty list. |
| FR-3 | **Installing on start.** After the project store is opened and before devices, alarms, scripts, scheduler and project runtimes start, the server compares the store's list with its own installed plugins and installs every recorded plugin it is missing, at the recorded version. Then it loads them, as for plugins already installed. |
| FR-4 | **Failures don't block the start.** If a plugin can't be installed (no network, registry error, build failure, time limit), the server logs it and starts without that plugin. Its devices report an error as they do today. The next start tries again. One install can't hold the start for longer than a time limit. |
| FR-5 | **Nothing is removed automatically.** A plugin installed on the server but not in the store's list stays installed. It is added to the list only by the one-time recording of FR-2 (or by a copy, FR-11), never by a later start. A plugin removed on another server isn't removed here. |
| FR-6 | **Several servers on one PostgreSQL store.** Every server records into, and installs from, the same list. A plugin installed on one server is installed on the others at their next start (open question 6). |
| FR-7 | **Can be turned off.** A server setting turns the automatic installation off (recording keeps working). With it off, the server only logs which recorded plugins are missing. |
| FR-8 | **Visible.** Settings → Plugins shows, for each plugin, whether it is in the project store's list and whether it is installed on this server. A recorded plugin that failed to install shows the error. |
| FR-9 | **Who can change it.** Only administrators change the list, through the existing Plugins dialog and API (unchanged permissions). The list is never changed from a project file import. |
| FR-10 | **Docs.** Settings (Plugins), project storage schema, Known limitations, CHANGELOG. |
| FR-11 | **Switching the project storage** (Settings → Project storage, SQLite ↔ PostgreSQL or another PostgreSQL store; also the switch done at start when the storage type changed). The switch works while the server runs, so the plugins are brought in line during the switch, before the runtime starts again: **(a)** when the project is *copied* to the new store, the old store's recorded plugins that the new store doesn't list are added to its list (the copied project's devices need them; recorded versions already in the new store are kept); **(b)** when an existing project of the new store is *opened* or an *empty* one created, the list isn't copied; **(c)** in every case, the new store's list is then recorded once if it never was (FR-2), and its missing plugins are installed (FR-3, FR-4, FR-7). The old store's list isn't changed, and nothing is uninstalled. Opening another project of the same store changes nothing (same list). |

## 4. Acceptance criteria

| ID | Given / When / Then |
|---|---|
| AC-1 (FR-1) | **Given** a server on a SQLite store, **when** an administrator installs `node-opcua` and then a custom package, **then** both are in the store's list with their versions; **when** one is removed, **then** it leaves the list. |
| AC-2 (FR-3) | **Given** the SQLite project file of AC-1 copied to a server without those plugins, **when** that server starts, **then** it installs them before its devices start, and an OPC UA device connects without any manual step. |
| AC-3 (FR-3, FR-6) | **Given** two servers on one PostgreSQL store, **when** a plugin is installed on the first and the second restarts, **then** the second installs it. |
| AC-4 (FR-4) | **Given** a recorded plugin that can't be installed (no network), **when** the server starts, **then** it starts within the time limit without it, the failure is logged, and Settings → Plugins shows it as recorded, not installed, with the error. |
| AC-5 (FR-2, FR-5) | **Given** an existing installation with plugins and a store without a list, **when** it starts on the new version, **then** the list holds its installed plugins and nothing is removed. |
| AC-6 (FR-7) | **Given** automatic installation turned off, **when** the server starts with missing recorded plugins, **then** it installs nothing and logs them. |
| AC-8 (FR-11) | **Given** a server on a SQLite store without plugins and a PostgreSQL store that lists `node-opcua`, **when** the administrator switches to PostgreSQL opening its project, **then** `node-opcua` is installed before the runtime starts again and the SQLite list stays empty. **Given** a server on a SQLite store that lists `modbus-serial` and a PostgreSQL store that lists `node-opcua`, **when** the administrator switches and *copies* the project, **then** the PostgreSQL list holds both and both are installed. The same holds from PostgreSQL to SQLite. |
| AC-7 (regression) | A server whose store list matches its installed plugins starts as before: no install is run and the start is not slower. The server suite passes. |

## 5. Non-goals

- Removing plugins automatically, or keeping running servers in step live (no install while running
  because another server installed something).
- Gateways (`FUXA_ROLE=gateway`): they have no project store. Their plugins stay manual.
- Installing without network access (an offline package cache or mirror). The server uses the
  registry npm is configured with, as the Plugins dialog does today.
- Plugins bundled with the server itself (in its own `node_modules`): they ship with the server and
  aren't recorded.
- Carrying the list in a project export file (JSON).

## 6. Open questions (proposed behaviour in bold)

1. **Per store or per project?** The store holds several projects, while plugins are installed per
   server. **Proposed: one list per project store, shared by all its projects** (a plugin serves
   every project the server runs). Alternative: per project, which follows a project that is
   exported and imported but needs merging when one server runs several projects.
2. **Version.** **Proposed: a missing plugin is installed at the recorded version; a plugin
   installed at a different version is left as it is and the difference is logged.** Alternative:
   reinstall to match, which can downgrade a server.
3. **When the list changes on its own server.** **Proposed: only after a successful install or
   removal through the Plugins dialog**, not on every scan.
4. **Time limit per install.** **Proposed: 5 minutes per plugin**, configurable; native drivers such
   as `node-snap7` or `odbc` can compile on install.
5. **Default of the setting (FR-7).** Anyone who can write the project store could make every
   server on it install npm packages, which run code on install. This is the same trust level as
   project scripts, which already run on the server from the store. **Proposed: on by default, with
   a setting to turn it off for locked-down sites.**
6. **Other running servers of a PostgreSQL store.** **Proposed: they install at their next start
   only**, and Settings → Plugins on them shows the plugin as recorded, not installed. Alternative:
   a notification that installs it while they run.
7. **Device types without their plugin.** **Proposed: out of scope.** Inferring the needed plugins
   from the project's device types could be added later; recording what is installed covers custom
   packages and services (Node-RED, charts) that devices don't name.
