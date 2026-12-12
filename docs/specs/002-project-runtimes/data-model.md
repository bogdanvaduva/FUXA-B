# Data model 002: Several projects running at once

## 1. Setting

```js
runtimeProjects: ['line-2', 'utilities']   // names of projects of the store, run in addition to the open one
```

## 2. ProjectRuntime info

```json
{ "id": 4, "name": "line-2", "state": "running", "devices": 3, "error": null }
```

`state`: `starting` | `running` | `stopped` | `error` | `unknown` (name not in the store, `id` null).

## 3. GET /api/runtimes

```json
{
  "open": { "id": 1, "name": "default" },
  "projects": [
    { "id": 4, "name": "line-2", "state": "running", "devices": 3, "error": null },
    { "id": null, "name": "old", "state": "unknown", "devices": 0, "error": "project not found" }
  ]
}
```

## 4. Socket

* Handshake query: `project=<name>` (optional).
* `project-access`: `reason` gains `'not-running'`.

## 5. Page URL

`/home?project=<name>`, `/view?project=<name>&...`: views of a running project.
