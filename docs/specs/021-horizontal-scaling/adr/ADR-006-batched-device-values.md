# ADR-006: One batched device-values message per window

Status: Accepted 2026-12-15

## Context
Today a view receives one `device-values` message per device change event. With 100 devices changing every second and 200 views, the number of socket messages per second becomes the cost. The PRD asks for a window (default 100 ms) with the latest value per tag.

## Decision
* Per socket, the dispatcher collects the changed subscribed tags of all devices during the window and sends **one** message `device-values` with `{ batch: [ { id: deviceId, values: [...] }, ... ] }`.
* The client (`hmi.service.ts`) accepts both the old shape `{ id, values }` and the new `batch`; the server sends the batch shape only to clients that announce it in the handshake query (`vb=1`), so an old cached client keeps working until reload.
* Window 0 keeps today's behaviour (one message per event).

## Consequences
* A client change and a client build.
* At most `1000 / window` messages per second per view.
