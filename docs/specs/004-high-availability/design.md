# Design 004: High availability

| | |
|---|---|
| Status | Approved 2026-12-12 |

## 1. Settings

```js
ha: { enabled: false, node: '', leaseSeconds: 15 },
```

`FUXA_HA_ENABLED=true`, `FUXA_HA_NODE` override them. `node` defaults to `<hostname>:<pid>`. Settings version 1.6.

## 2. Server

### 2.1 `runtime/ha/pg-lease.js`

`create({ settings, logger })` → `{ init(), claim(projectId, node, seconds) → { owner, expiresAt, mine }, release(node), get(projectId), close() }`. Own `pg.Pool` (max 2) from `postgres.getConnectionOptions(settings)`; `CREATE TABLE IF NOT EXISTS <schema>.fuxa_ha_lease (...)`.

```sql
INSERT INTO <t> (project_id, owner, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))
ON CONFLICT (project_id) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
WHERE <t>.owner = EXCLUDED.owner OR <t>.expires_at < now()
RETURNING owner, expires_at
```

No row returned: read the current owner (`mine: false`).

### 2.2 `runtime/ha/index.js`

`create({ settings, logger, leaseStore, projectId: async () => id, onChange(role) })`:
* `enabled()`: `settings.ha.enabled` and `settings.storage.type === 'postgres'` (else a warning once, and off).
* `start()`: one claim at once, then every `leaseSeconds / 3`. `role` `active` while claims succeed. A claim error keeps the role until `leaseSeconds` have passed since the last success, then `standby`.
* `stop()`: stops the timer, releases (`release(node)`), role `standby`.
* `role()`, `status()` → `{ enabled, node, role, projectId, owner, expiresAt }`.
* HA off: `role()` is always `active`, `start/stop` do nothing.

### 2.3 Runtime (`runtime/index.js`)

* `processing` flag. `startProcessing()`: scheduler load, devices, alarms, notificator, scripts, jobs start, `projectRuntimes.reconcile()`. `stopProcessing()`: the stops of today's `stop()` plus `projectRuntimes.stopAll()`.
* `start()`: `project.load()`, `live.reattachAll()`, then `startProcessing()` if `ha.role() === 'active'`; `ha.start()` (the first claim calls `onChange`).
* `onChange('active')` → `startProcessing()`, `onChange('standby')` → `stopProcessing()` and `gatewayHub.closeAll('standby')`.
* `stop()`: `stopProcessing()`; `restart()` keeps the lease.
* `update()` and `_applyExternalChange()`: managers only while `processing` (the project data is reloaded anyway).
* Exports `get ha()`, `isProcessing()`.

### 2.4 Gateway hub

`init` option `accepts: () => boolean`; `false` → close `4503 'standby'`. `closeAll(reason)`.

### 2.5 REST (`api/ha`)

* `GET /api/ha/health`: no auth; `200 { role: 'active' }` / `503 { role: 'standby' }`.
* `GET /api/ha/status`: admin; `ha.status()`.

## 3. Gateway agent

* `settings.js`: `server` string with commas, or array → `gw.urls` (each through `serverUrl`); `gw.url` = first, kept for logs.
* `agent.js`: `urlIndex`; each close → `urlIndex = (urlIndex + 1) % urls.length`; delay `reconnectMin` while the round isn't complete, the backoff after a round without an open connection; 4503 → next at once (`reconnectMin`); 4401/4400/4409 → as today.

## 4. Tests

`test/ha/haLease.test.js` (in-memory lease store: roles, takeover, release, claim errors), `test/ha/pgLease.test.js` (real PostgreSQL, `FUXA_TEST_PG`), `test/ha/haRuntime.test.js` (live runtime harness: standby starts nothing, update ignored, change to active starts), `test/gateway/gatewayFailover.test.js` (agent with two hubs, one standby), `test/api/haApi.test.js`.
