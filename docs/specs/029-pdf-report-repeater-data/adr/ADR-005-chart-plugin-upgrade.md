# ADR-005 — Upgrade the report chart plugin to chart.js 4

Status: Accepted 2026-12-17 (owner's choice "Upgrade in spec 029")

## Context

Report charts are drawn by the optional plugin **Chart image for Report**: `chartjs-node-canvas` 3.2.0 with
`chart.js` 2.9.4, which pulls `canvas` 2.11.2. `canvas` 2.11.2 has no prebuilt binary for Node 22 (ABI 127): the
download is a 404 on Windows, and Linux falls back to compiling, which needs the Cairo/Pango headers and a
compiler (absent from both Docker images). bSCADA requires Node 22, so no report could draw a chart, whatever its
data. `chartjs-node-canvas` 5.0.0 uses `canvas` 3 (N-API binaries for Windows, Linux, macOS) and `chart.js` 4;
checked on Node 22 / Windows: it renders.

## Decision

- Registry versions `chart.js` 4.5.1 and `chartjs-node-canvas` 5.0.0.
- The image configuration is written for chart.js 4, for tag and Repeater data charts alike. The x axis is
  **linear in milliseconds** with ticks placed by us at whole hours (period up to 2 days) or days and labelled in
  the server's local time: chart.js 4's time axis needs a separate date adapter package, which would be a third
  plugin package.
- An installed plugin with a lower major version than the registry is **outdated**: `GET /api/plugins` says so
  and the Plugins page shows **Update**. Installing either chart package installs both, `chart.js` first (npm
  refuses `chartjs-node-canvas` 5 next to `chart.js` 2: peer conflict).
- The plugin runtime folder approves the install script of `canvas` only (`allowScripts` in its
  `package.json`): npm 12 blocks unapproved install scripts and `canvas` downloads its binary in its own.
- Until updated, a report chart prints a note asking to update the plugin (the old chart.js would misread the
  new configuration).

## Alternatives

- **Keep chart.js 2 and pin a canvas that builds**: there is none for Node 22 without build tools. Rejected.
- **Add build tools and Cairo to the Docker image**: larger image, and Windows still has no binary. Rejected.
- **chart.js 4 time axis with a date adapter**: one more package to install and keep in step. Rejected.

## Consequences

- Report charts work on Node 22. A tag chart's PDF image changes look (chart.js 4), same data (PRD FR-10 amended).
- Servers with the old plugin must update it once (Plugins page); the project store records the new versions,
  so the other servers of the store install them (spec 018).
