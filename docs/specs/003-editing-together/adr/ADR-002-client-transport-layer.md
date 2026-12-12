# ADR-002: Revisions handled in the client transport layer

Status: Accepted 2026-12-12

## Context
The editor saves through about 25 call sites of `setServerProjectData`.

## Decision
`ResWebApiService` maps a command to its item key (`<table>:<name>`, the same rule as the server), adds the known revision, records the new one, and shows the conflict message. The call sites don't change.

## Consequences
* One place to test.
* The key rule exists twice (server and client); a test checks the client rule against the server's commands.
