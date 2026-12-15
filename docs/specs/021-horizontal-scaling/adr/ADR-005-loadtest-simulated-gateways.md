# ADR-005: Load test as simulated gateways and views in one process

Status: Accepted 2026-12-15

## Context
The load test must run without plant devices, against one server and the scaled mode, and measure the delay from device to view. Measuring a delay across two machines needs synchronized clocks.

## Decision
* `tools/loadtest` starts simulated **gateways** that speak the existing gateway protocol (hello, config, values, backfill) with an API key, so the devices are gateway devices of a test project; and simulated **views** (socket.io clients) that log in, subscribe to S tags and receive values.
* Every simulated value carries its send time; the view computes the delay on the same process clock.
* The project with N tags on D devices is generated and imported through the REST API; the server metrics are read from `GET /api/scale/health`.
* Result: a JSON report and a Markdown summary with pass/fail against the PRD targets.

## Consequences
* The measured path includes the hub, the gateway proxy, DAQ, alarms and the dispatcher; polling drivers (Modbus, OPC UA, …) are not measured.
* The load generator itself can become the limit: it reports its own event-loop delay and can be split over several processes for the scaled run (delay is then measured per process).
