# ADR-010: Load acceptance of the scaled mode on a real cluster deferred (tech debt)

Status: Accepted 2026-12-15 (approved by the project owner with the verify report of spec 021)

## Context
The verify gate of spec 021 needs test evidence for every acceptance criterion. The functional behaviour of the
scaled mode is tested: in memory, and over a real Redis and a real PostgreSQL with two front servers and two workers
in one process (`test/scale/cluster.test.js`). Some criteria can only be shown by measurement on several machines
under load (the reference setup of PRD §6: 4 vCPU and 8 GB per process host, a load balancer, real network cuts):

* AC-2: CPU per change with 10× more unsubscribed tags (measured at 100 000 tags);
* AC-8: views reconnecting to the other front within 10 s through a load balancer;
* AC-10: a gateway failing over between two real front servers with backfill stored once;
* AC-11: a 2-minute Redis outage with the history of the whole outage stored;
* AC-13: a worker killed under load;
* AC-14: throughput with 4 workers at least 1.6 × the throughput with 2;
* AC-20: the targets of PRD §6 passed on the reference setup and published.

No such setup is available in the development environment (one Windows machine, Docker).

## Decision
Close spec 021 with these criteria marked **partial** in the verify report, each with the evidence that exists,
and keep them open as tech debt:

* the scaled mode stays documented as not yet measured on a cluster (Known limitations in `docs/index.md`,
  status table of `docs/HowTo-Scaling.md`);
* the measurements are made with `npm run loadtest` against a multi-machine cluster before the scaled mode is
  recommended for production, and their numbers are added to `docs/Scaling-Benchmarks.md`;
* the verify report is then updated and this ADR set to Superseded.

## Consequences
* The code of the scaled mode can be merged and tried; operators are warned that it is unmeasured at scale.
* A regression in the load behaviour of the scaled mode is not caught by CI until a cluster load run exists.
* If the measurement fails a target (for example AC-14), a follow-up spec fixes it; the design may change.
