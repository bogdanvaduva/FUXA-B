# Tasks 011

One task at a time (AGENTS.md, Phase 5). The user asked to finish all gateway
phases on 2026‑12‑13; that instruction approves this spec and the
implementation sequence. Client changes ship with a production rebuild of
`client/dist` in a separate "Build" commit.

| Task | Content | Acceptance |
|---|---|---|
| TASK‑1101 | Key binding: `gateway` field on the hub auth check (`runtime/gateway/hub.js`), `ApiKey.gateway` client model + dialog input + list column + i18n. Test: bound key refused for other id (4401), accepted for its id, unbound key accepted anywhere | **Given** the hub test config, **when** gateways connect with bound/unbound keys, **then** only the bound id is accepted (AC‑4) |
| TASK‑1102 | Attributes forwarding: protocol `ATTRIBUTES`, hub `readNodeAttribute`, agent `_onAttributes`, `GatewayProxy.readAttribute`. Test: round‑trip through hub+agent with fake driver | **Given** a gateway OPC UA fake device, **when** the proxy reads an attribute, **then** the agent's result returns (AC‑5) |
| TASK‑1103 | Scale scripts: config source attaches referenced scripts; agent runner (`MyScriptModule`) wired as the devices' `scriptsMgr`; remove the unsupported stub/warning. Test: fake driver using `device-utils` scaling through the agent applies read+write scale scripts | **Given** a tag with scale scripts on a gateway, **then** values arrive scaled and writes converted (AC‑3) |
| TASK‑1104 | Backfill: agent bounded buffer + `BACKFILL` send before snapshot; hub `backfill` event; proxy DAQ‑only write honoring per‑tag DAQ settings over the batch. Tests: offline samples land in DAQ with original ts and live vars untouched; overflow drops oldest + warns | **Given** disconnect/reconnect with changes in between, **then** DAQ gets the buffered samples and views show the latest (AC‑1, AC‑2) |
| TASK‑1105 | Docs (HowTo‑Gateway, Architecture, `docs/index.md` known limitations, CHANGELOG) + full gates (server + client suites, ESLint, production build) | **Then** the phase‑1 limits are gone from the docs and suites are at baseline (AC‑6) |
| TASK‑1106 | Phase 6 verify report (`verify-report.md`) | **Then** every AC has evidence; deviations recorded |
