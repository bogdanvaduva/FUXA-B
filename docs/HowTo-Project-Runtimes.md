# Several projects running at once

A bSCADA server keeps all its projects in one store, and the editor opens one of them: the **open project**. A server can also keep other projects of the store **running** at the same time. Each running project reads its own devices, records its own history and sends its live values to the users who open its views.

Use this when a plant is split into several projects (lines, buildings, utilities) and one server should run them all, or when gateways read the devices of several projects.

## Choose the projects that run

Add the project names to `runtimeProjects` in `_appdata/settings.js`:

```js
runtimeProjects: ['line-2', 'utilities'],
```

Or from the editor: **Settings → Availability**, tick the projects (a name no longer in the store is shown and
marked), **Save**, and restart the server.

![Settings → Availability: high availability and the projects that run in addition to the open one](images/settings-availability.png)

The open project always runs; leave it out of the list (if you list it, it is ignored). The list is applied when the server starts and whenever the settings are saved. A name that is not in the store is skipped and logged once.

To check what runs, an administrator calls `GET /api/runtimes`:

```json
{
  "open": { "id": 1, "name": "default" },
  "projects": [
    { "id": 4, "name": "line-2", "state": "running", "devices": 3, "error": null },
    { "id": null, "name": "old", "state": "unknown", "devices": 0, "error": "project not found" }
  ]
}
```

`state` is `starting`, `running`, `stopped`, `error` (the message is in `error`) or `unknown` (not in the store).

## Open the views of a running project

Add `?project=<name>` to the address of the views, for example:

```
https://scada.example.com/home?project=line-2
```

The page loads that project's views and receives its live values. You can bookmark the address. The same access rule as for the open project applies: a project restricted to some groups or roles is shown only to their users, and administrators always have access. When the project isn't running, the page shows "The project ... is not running on this server".

The editor always works on the open project. To edit another project, open it in the editor (Setup rail → **System > Settings** → **Project storage**, see [Project storage migration](storage-migration.md)) or edit it through the API with `?projectId=<name>`.

## What runs in each project

| | Open project | Other running projects |
|---|---|---|
| Devices, including gateway devices | Yes | Yes |
| History (DAQ) | Yes | Yes, in the project's own history scope |
| Live values and device status in the views | Yes | Yes |
| Writing tags, history charts | Yes | Yes |
| Alarms, notifications, scripts | Yes | Yes: own managers, alarm state and history stored under the project (spec 021) |
| Scheduler | Yes | Yes: own schedulers, stored under the project (spec 021) |
| Recipes, reports | Yes | No |
| Editing with live values | Yes | No |

Each running project checks its own alarms, sends its own notifications and runs its own scripts (with its own tags);
its alarm status and script console output go only to the views of that project. Its schedulers run their slots with
its own tags and actions, and their states go only to its views. Recipes and reports run only for the open project.

The views of a running project send their alarm, script and scheduler requests with `?project=<name>`, so the
alarm table, acknowledgements, alarm history, scripts, system functions and the scheduler control act on that
project. The REST API takes the same query:

| Endpoint | With `?project=<name>` |
|---|---|
| `GET /api/alarms`, `GET /api/alarmsHistory`, `POST /api/alarmack`, `POST /api/alarmsClear` | the alarms of that project |
| `POST /api/runscript`, `POST /api/runSysFunction` | the scripts of that project; a non-admin may call the system functions listed in that project's Frontend Script Access |
| `GET` / `POST` / `DELETE /api/scheduler` | the schedulers of that project |

Without `?project`, or with the name of the open project, they act on the open project. The answer is 404
`project_not_found` for an unknown name, 409 `project_not_running` for a project that does not run on this server,
and 403 `project_forbidden` when the user may not open that project.

## Changes

* A device saved through the API (`/api/projectData?projectId=<name>`, `/api/project?projectId=<name>`) restarts the devices of that project only.
* When another bSCADA server on the same PostgreSQL store changes a running project, that project restarts its devices.
* Saving the settings, or saving the open project, restarts every project.

## Gateways

A gateway reads the devices of every project of the store that names it. Their values are used by every project that runs on the main server: the open project and the projects in `runtimeProjects`. See [Gateways](HowTo-Gateway.md).

For developers: the design is in `docs/specs/002-project-runtimes`.
