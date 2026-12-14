# ADR-003: Install the list on every application, retry failures once a minute, keep the errors on disk

Status: Accepted 2026-12-14.

## Context
Spec 019's gateway applies the plugin list only with a new configuration revision. After a restart, the
revision comes from the cache, so the identical configuration from the main server is skipped and a failed
or deleted plugin is never installed again. The cache didn't keep the list. A device created without its
driver stays without it.

## Decision
* The cache keeps `plugins` next to `projects`.
* The plugin list is applied at start (local + cached), on every `config` message (new revision or not;
  the hub sends one on every connection), and after a successful installation the devices whose `dev` is
  missing are created again. Devices that run are not touched.
* `plugins.ensureInstalled(list, { retryDelayMs: 60000 })` skips a plugin whose last failure is more
  recent than the delay. An installed plugin costs one folder scan, no npm call.
* Install errors are kept in `<packageDir>/plugin-errors.json` (`name → { version, message, time }`),
  written by the plugins module and the command, so `plugins list` shows them with FUXA-B stopped. A
  successful installation removes the entry.

## Consequences
* A gateway recovers by itself once the network, mirror or bundle is there, at the latest at the next
  reconnection or restart.
