# ADR-002: Device (or gateway) as shard unit, leased, assigned by a coordinator

Status: Accepted 2026-12-15

## Context
One project may hold all 100 000 tags, so the work of one project must be split. Drivers keep a connection per device and a device's tags are polled together; the devices of one gateway arrive on one connection. Two readers of one device must never exist (double writes to a PLC).

## Decision
* Shard key: `(project id, device id)`, or `(project id, 'gw:' + gateway id)` for all the devices of one gateway.
* `fuxa_shard_lease (project_id, shard, owner, expires_at, epoch)`: claimed and renewed with an atomic upsert like `fuxa_ha_lease`; `epoch` grows at each change of owner. A worker that cannot renew stops the shard before its own view of the expiry.
* One worker holds the **coordinator** lease (`fuxa_shard_lease` with shard `'coordinator'`). It reads the live workers from `fuxa_nodes` and the tag count per shard, and writes `fuxa_shard_assignment (project_id, shard, target, moved_at)`: spread by tags, fewest moves, a shard moved at most once per minute unless its owner is gone.
* Workers release the leases of shards no longer assigned to them (stopping the device first), then claim the ones assigned to them once free or expired.

## Consequences
* No device is split; a very large single device is one worker's load (PRD non-goal).
* Takeover time = lease time + claim interval; with the spec 004 default (15 s lease) it is within the 30 s target.
* The assignment is deterministic and visible (`GET /api/scale/status`).
