# ADR-002 — `@name` parameters are compiled on the server into bound parameters

Status: Accepted 2026-12-17 (approved with the plan).

## Context

The period and the item fields must reach the query (PRD FR-3, FR-4) without ever changing it (FR-5). The
runners are SQLite (`sqlite3`: DAQ storage, App DB, project tables) and PostgreSQL (`pg`: DAQ storage, project
database as reader). Their placeholder syntaxes differ: SQLite takes `?`, `?NNN`, `:name`, `@name`, `$name`;
`pg` takes only `$1…$n`. `node-sqlite3` fails when an object binds a name the statement does not have, and
PostgreSQL cannot type a parameter used only as `$1 IS NULL`.

Alternatives:

1. **Text substitution with escaping.** Simple, but one escaping bug is an injection, and every dialect has its
   own rules. Refused by FR-5.
2. **Each dialect's own named syntax.** Works on SQLite only; PostgreSQL would need another syntax, so one line
   could not move between storages.
3. **One tokenizer on the server.** Read the SQL once, skipping string literals, quoted names, comments and
   PostgreSQL dollar quotes; every `@name` outside them (a letter or `_` right after `@`, not `@@`) becomes the
   dialect's numbered placeholder (`?N` / `$N`), the same number for every use of the same name. The value list
   is built in that order from the request; a name without a value binds NULL (PRD Q-3).

## Decision

Option 3, in a pure module `runtime/project/report-params.js` used by every runner and by the URL loader.

Values:

- `@from`, `@to`: the period as local date-times of the bSCADA server. SQLite gets `YYYY-MM-DD HH:MM:SS` (the
  form of `datetime()`); PostgreSQL gets the same with the UTC offset, so a `timestamptz` column compares the
  right instant whatever the session time zone and a `timestamp` column keeps the wall time.
- `@from_ms`, `@to_ms`: the same period in milliseconds (integers).
- `@<field>` (also a dotted path): an item field, when it is a string, number or boolean; anything else, or no
  value, binds NULL.
- In a URL the value is substituted encoded as a query value (`encodeURIComponent`), from the saved URL only.

On PostgreSQL every use of a name followed by `IS` is cast (`$N::text`; `::timestamptz` for `@from` / `@to`,
`::bigint`, `::double precision` or `::boolean` from a number or boolean value), so the documented pattern
`@device IS NULL OR device = @device` works on both. (Amended in TASK-002: casting only a name whose every use is
`IS` was not enough, PostgreSQL types the parameter at its first use.)

## Consequences

- The SQL text sent to the database is the saved text with placeholders only: no value is ever pasted in.
- A line written for one storage runs on the other as far as its SQL allows.
- `@` followed directly by a name is reserved in a line's SQL; PostgreSQL operators written with a space after
  `@` or as `@>` / `@@` are not affected. The line's Test lists the parameters found.
