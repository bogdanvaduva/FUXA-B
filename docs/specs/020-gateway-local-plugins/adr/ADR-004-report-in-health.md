# ADR-004: The plugin state travels in the health message

Status: Accepted 2026-12-14.

## Context
The main server must show which plugins a gateway lacks. A new message type would be logged as unknown by
an older hub every time.

## Decision
* The health message gets two optional fields:
  * `plugins: { installed: { name: version }, failed: [{ name, version, error, time }] }` for the names
    of the merged list, sent when it changed and after each (re)connection (not every 2 s);
  * `error` on a device item whose device has no driver, naming the plugin and its error when known.
  A health message with `plugins` is sent even when the gateway has no device.
* The hub keeps `conn.plugins` and `entry.error`; `GET /api/gateways` returns `plugins` per gateway and
  `error` per device. An older hub ignores the fields; an older gateway sends none (`plugins: null`).
* The editor: the Plugins page lists the gateways with their failed plugins; the device map shows the
  device's gateway error as the tooltip of its status.

## Consequences
* No protocol version change; both directions stay compatible.
