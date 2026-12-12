# Data model 001: Live updates per project

Status: Approved 2026-12-12 (with design.md)

No change to the project store, the settings or any database table. The data below lives in memory on sockets and in the live channel, plus three message and response shapes.

## 1. In-memory state

### 1.1 On each socket.io socket (server)

| Field | Type | Set by | Meaning |
|---|---|---|---|
| `projectId` | `number \| null` | `live.attach` | The project the socket is attached to; `null` = not attached |
| `projectRoom` | `string \| null` | `live.attach` | `'project:<id>'`, `'project:none'` (security off, project unknown) or `null` |
| `liveReady` | `Promise<ProjectAccess>` | `live.attach` | Pending until the current attach finishes; replaced on each attach |
| `userId`, `userGroups`, `isAuthenticated`, `tagsClientSubscriptions` | existing | `runtime/index.js` | Unchanged |

### 1.2 Live channel

| Field | Type | Meaning |
|---|---|---|
| `running` | `{ id: number \| null, name: string } \| null` | Cache of `projectSource()`; cleared by `reattachAll` |

Nothing else is stored. Connection counts are computed from `io.sockets.adapter.rooms` when they are asked for.

## 2. Socket messages

### 2.1 Server → client `project-access` (new)

Sent after every `attach`: on connection and on every `reattachAll`.

```ts
interface ProjectAccess {
    id: number | null;      // project id; null when the project is unknown
    name: string;           // project name, 'default' for the default project; '' when unknown
    granted: boolean;
    reason?: 'forbidden' | 'unavailable';   // only when granted === false
}
```

Examples:

```json
{ "id": 3, "name": "plant-a", "granted": true }
{ "id": 3, "name": "plant-a", "granted": false, "reason": "forbidden" }
{ "id": null, "name": "", "granted": false, "reason": "unavailable" }
```

### 2.2 Server → client `project-changed` (changed)

```ts
interface ProjectChanged {
    tables: string[];                       // existing
    project?: { id: number | null; name: string };   // new: the changed project
}
```

### 2.3 Unchanged payloads, new refusals

* `device-values` `{ cmd: 'set-unauthorized', var }` is also sent when the socket isn't attached.
* `daq-error` `{ gid, error: 'unauthorized' }` is new for an unattached socket.

All other events keep their payloads; only the set of receiving sockets changes.

## 3. Room naming

| Room | Members |
|---|---|
| `project:<id>` | Sockets granted access to project `<id>` |
| `project:none` | With security off, when the running project couldn't be resolved: every socket |

## 4. REST: `GET /api/live/connections` (admin)

```ts
interface LiveConnections {
    running: { id: number | null; name: string } | null;
    projects: Array<{ id: number | null; name: string | null; connections: number }>;  // one entry per non-empty project room
    unattached: number;     // sockets in no project room
    total: number;
}
```

```json
{ "running": { "id": 3, "name": "plant-a" },
  "projects": [ { "id": 3, "name": "plant-a", "connections": 3 } ],
  "unattached": 1, "total": 4 }
```

`name` is known only for the running project; other rooms, which are possible from phase 3, have `name: null`.
