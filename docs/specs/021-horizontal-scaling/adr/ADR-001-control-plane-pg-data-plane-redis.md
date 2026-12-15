# ADR-001: Control plane in PostgreSQL, data plane in Redis Streams

Status: Accepted 2026-12-15

## Context
The scaled mode needs two kinds of shared state. Ownership (which worker reads which device, which worker runs a project's alarms and scripts, which nodes exist) must be strictly consistent and survive restarts. Values, events and commands are high-volume (10 000 changes/s target), short-lived and need fan-out to every front server. The PostgreSQL project store is already required for several servers (spec 004) and holds the leases; the owner chose Redis Streams for the bus.

## Decision
* **PostgreSQL** holds the control plane: `fuxa_nodes` (node registry with role, health, settings key, last seen), `fuxa_shard_lease` and `fuxa_shard_assignment` (ADR-002), and the existing `fuxa_ha_lease`, reused as the project lease. Expiry uses the database clock.
* **Redis Streams** holds the data plane: one value stream and one event stream per project, one command stream per worker, one reply stream per front server, and a last-values hash per project. Streams (not pub/sub) so a reader that reconnects resumes from its last id and nothing is lost in a short outage; trimmed with approximate `MAXLEN`.
* Client library `ioredis` (Streams, Sentinel, TLS), loaded only in scaled mode.

## Consequences
* A Redis outage never changes ownership: workers keep their shards and keep storing history (ADR-008); only live values and commands stop.
* A PostgreSQL outage stops lease renewal: workers stop their shards before their lease expires, as with spec 004.
* Two infrastructure pieces in scaled mode; none without it.
* Redis Cluster is not supported (PRD non-goal): the streams of a project are on one Redis.
