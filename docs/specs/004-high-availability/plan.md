# Plan 004: High availability

| | |
|---|---|
| Status | Approved 2026-12-12 |
| PRD | [prd.md](prd.md) |

## Architecture

```
            load balancer  (GET /api/ha/health: 200 on the active server)
              │                         │
      main server A (active)     main server B (standby)
      devices, alarms, scripts,  editor, views, API only
      DAQ, gateways              refuses gateways (4503)
              │                         │
              └──── PostgreSQL store ───┘
                    fuxa_ha_lease (project id -> owner, expires)
                          ▲
              gateways: server: [B, A] -> fail over to A
```

* **Lease** (`runtime/ha`): a row per project in `<schema>.fuxa_ha_lease`. A server claims or renews the lease of its open project with one atomic `INSERT … ON CONFLICT DO UPDATE … WHERE owner = me OR expires_at < now()`, every third of the lease time. It is active while it holds the lease. A clean stop deletes its rows (ADR-001).
* **Runtime**: `start()` loads the project as today; devices, alarms, notifications, scripts, jobs, scheduler and project runtimes start only on the active server (`startProcessing`), and stop when it loses the lease (`stopProcessing`). `update()` and the changes from other instances apply to the managers only while processing (ADR-002).
* **Gateway hub**: refuses connections on a standby server (`4503 standby`), and closes the connected gateways when the server becomes standby.
* **Gateway agent**: `server` is a list (array, or comma-separated in `FUXA_GATEWAY_SERVER`); after each close it tries the next URL, with the backoff applied once a whole round failed (ADR-003).
* **API**: `GET /api/ha/health` (no authentication: `200 {"role":"active"}` / `503 {"role":"standby"}`), `GET /api/ha/status` (admin: node, role, project, lease expiry).

## ADRs

* [ADR-001 Lease row in the project store](adr/ADR-001-lease-in-project-store.md)
* [ADR-002 Active/standby per server, not per project](adr/ADR-002-active-standby-per-server.md)
* [ADR-003 Gateway URL list with round-robin failover](adr/ADR-003-gateway-url-list.md)

## Risks

| Risk | Mitigation |
|---|---|
| Clock skew between servers | `now()` of PostgreSQL is used for the expiry, never the server clocks. |
| The active server is cut from the store but not from the PLCs | It can't renew; it stops processing when its own lease time has passed without a successful renewal, so it stops before a standby can take over. |
| Failover gap | Lease 15 s by default: values are not read for up to the lease time. |
