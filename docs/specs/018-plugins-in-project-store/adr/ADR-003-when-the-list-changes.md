# ADR-003: The list changes after a Plugins API change, and once by a seed

Status: Accepted 2026-12-14.

## Context
If every start wrote what it scans, a plugin removed on one server would come back when another
server that still has it restarts, and servers on one store would keep rewriting each other's
versions. If nothing seeded the list, every existing installation would start with an empty list
after the upgrade, and the first copy of its store would install nothing.

## Decision
* `POST /api/plugins`: after `addPlugin` succeeds, the plugin is written to the list with the
  version actually installed. `DELETE /api/plugins`: after `removePlugin` succeeds, it is removed
  from the list. A failure to write the list is logged and doesn't fail the request (the plugin is
  installed or removed on this server either way).
* Seed: at start, if `storemeta` has no `plugins.recorded`, the server writes the plugins installed
  in its runtime package folder (`dynamicPackage`, the ones Settings → Plugins can remove) and the
  marker, in one transaction. On PostgreSQL the marker is inserted with `ON CONFLICT DO NOTHING`
  first; a server that didn't insert it doesn't seed. Plugins bundled in the server's own
  `node_modules` are never recorded.
* Nothing else changes the list. Nothing is uninstalled because of the list.

## Consequences
* After the seed, a plugin installed by hand with npm (outside the dialog) isn't recorded until it
  is installed through the dialog.
* Removing the last plugin leaves an empty list with the marker set, so it stays empty.
