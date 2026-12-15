# ADR-003: Own live bridge instead of a socket.io adapter

Status: Accepted 2026-12-15

## Context
Front servers must give their views the values, alarms, status and script output produced on workers. A socket.io adapter (Redis or Redis Streams) makes `io.to(room).emit` reach every server, but workers have no socket.io server, values must still be filtered per socket (subscriptions, tag permissions, spec 012), and `runtime.live` is already the single place where live data is sent (`noDirectEmit` test).

## Decision
* The processing side publishes **domain events** (device status, alarms status, script console, `$setView`, project changed) to the project's event stream, and values to the value stream.
* Each front server's live channel reads both and applies its own rules: rooms per project, value dispatcher with per-socket subscriptions and permissions.
* No socket.io adapter. Presence keeps the PostgreSQL NOTIFY channel of spec 003.

## Consequences
* Values are encoded once per front server for its own sockets, not broadcast between servers.
* Workers stay free of socket.io.
* Socket-to-socket features across servers (none today) would need the bridge too.
