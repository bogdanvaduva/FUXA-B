# ADR-001: Lease row in the project store

Status: Accepted 2026-12-12

## Context
The servers already share the PostgreSQL project store and nothing else (no extra coordination service).

## Decision
A table `fuxa_ha_lease (project_id integer primary key, owner text, expires_at timestamptz)` in the project schema. Claim and renewal are a single atomic upsert that only succeeds for the current owner or after expiry, using the database clock.

## Consequences
* No new infrastructure; works wherever the store works.
* HA requires the PostgreSQL store; with SQLite, HA settings are ignored with a warning.
