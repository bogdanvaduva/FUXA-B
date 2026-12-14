# ADR-001: The plugin list is a store-wide table of the project store

Status: Accepted 2026-12-14.

## Context
Plugins are installed per server and serve every project the server runs. The project store
holds several projects; every project table is scoped by `project_id`. The list must travel with
the store: with the SQLite file when it is copied, and through the shared PostgreSQL schema.

## Decision
* A table `plugins` (`name` primary key, `version`, `value` JSON with `group`, `type`, `module`,
  `custom`, and `updated` time) in the project store, without `project_id`.
* A table `storemeta` (`name` primary key, `value`) for store-wide markers. The first is
  `plugins.recorded`, which means the list has been seeded.
* Both are created by the backends' bind step, like the other tables, on SQLite and PostgreSQL.
  They are outside `TableType`, so project save, clear, export and import never read or write
  them.
* The facade `prjstorage` exposes `getPluginList()`, `setPluginEntry(entry)`,
  `removePluginEntry(name)` and `seedPluginList(entries)`. A backend without them resolves an empty
  list and records nothing.

## Consequences
* Copying `project.fuxap.db` carries the list. All servers of a PostgreSQL store share one list.
* A project exported as JSON doesn't carry it (PRD non-goal).
* Spec 017's ADR-002 rule doesn't apply: these tables are FUXA-B's own, not integrator objects.
