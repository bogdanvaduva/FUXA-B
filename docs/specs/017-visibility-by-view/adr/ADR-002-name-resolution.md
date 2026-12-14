# ADR-002: The bound name is resolved in the catalogue: function first, then view or table

Status: Accepted 2026-12-14.

## Context
The binding stores one name. It now names either a function (PostgreSQL only) or a view or table (both stores). The name comes from the project configuration and ends up in SQL text, which an identifier can't avoid.

## Decision
* The name must be an identifier: `name` or `schema.name` on PostgreSQL, `name` or `main.name` on SQLite, each part `[A-Za-z_][A-Za-z0-9_]*`. Anything else is refused before any query (fail closed, logged).
* PostgreSQL: if a function with the name exists, it is called as in spec 008, quoted exactly as written. Otherwise `to_regclass(name)` looks the name up with the database's own folding; a table, view or materialized view found there is read as rule rows, using the schema and name from the catalogue, quoted. Otherwise the binding fails closed.
* SQLite: the default name `fuxa_element_visible` reads the table `fuxa_element_visibility`, as in spec 013. Any other name is looked up in `sqlite_master` (`type IN ('table', 'view')`, without case); the stored name is used, quoted.
* The `groups` column is read only when the catalogue lists it (`pg_attribute`, `pragma_table_info`). The required columns are not checked in advance: a missing one makes the query fail, which fails closed.
* Rows are read with `WHERE project = ? AND view_id = ? AND element_id IN (...)` (`= ANY($n)` on PostgreSQL), every value a parameter.

## Consequences
* A function and a relation with the same name: the function wins, so existing bindings never change meaning.
* Functions stay case-sensitive as today; relations follow the database's folding (PRD open question 4).
