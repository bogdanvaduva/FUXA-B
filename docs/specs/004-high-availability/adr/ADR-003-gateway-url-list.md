# ADR-003: Gateway URL list with round-robin failover

Status: Accepted 2026-12-12

## Context
A gateway must find the active server among several, with or without a load balancer.

## Decision
`gateway.server` accepts a list. After each close the agent moves to the next URL; the reconnection backoff grows only after a whole round without a successful connection. A standby refusal (4503) moves on at once.

## Consequences
* Works without a load balancer; with one, give its single URL as today.
