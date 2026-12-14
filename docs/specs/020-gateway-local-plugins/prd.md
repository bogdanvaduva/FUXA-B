# PRD 020 — Plugins installed locally on a gateway

Status: Approved 2026-12-14, with the proposed answers to open questions 1 and 2; question 3 is decided in the plan (ADR-002).

## Problem

A gateway has no project store, no editor and no API, so the only way it gets plugins (device drivers) is
from the main server (spec 019, FR‑4). The main server sends the plugins needed by the gateway's devices
in their configuration. The gateway installs them from the npm registry. This approach has these gaps:

1. **There is no supported local way to install a plugin.** An operator can't prepare a gateway on site
   or before the main server is reachable. The docs say "install them on the gateway by hand" without
   saying how.
2. **Installing needs the public package registry.** Gateways usually sit on plant networks with no
   internet access. There, every installation fails, and nothing else can be used.
3. **A failed installation is not tried again.** The gateway skips a configuration whose revision it
   already has, and after a restart it takes the revision from its cache. A plugin that failed to install
   once (network down, time limit), or that was deleted, stays missing until the project changes.
4. **The gateway's cached configuration doesn't keep the plugin list.** After a restart without the main
   server, the gateway can't tell which plugins its devices lack.
5. **Nobody can see which plugins a gateway lacks.** The main server and its users can't see that a
   gateway's device doesn't start because its driver is missing. They can only read the gateway's log.

## Users

- **Plant / OT engineer** who installs and maintains gateways, often on site, often without internet.
- **SCADA administrator** who runs the main server and needs to know why a gateway's device is offline.
- **Integrator** who builds gateway images (containers, prepared machines) before they're shipped.

## Goals

- A gateway can get its plugins without the main server and without the public registry.
- Plugins missing on a gateway are installed again until they're there, with no project change needed.
- A missing plugin on a gateway is visible on the main server.

## Non-goals

- A plugin user interface on the gateway (it stays headless).
- The main server sending a gateway its custom (non-driver) plugins. The local list (FR‑1) covers them.
- Recording plugins in the project store from a gateway. A gateway has no project store.
- Changing how servers share plugins through the project store (spec 018 / 019).
- Signing or verifying package contents beyond what the package manager already does.

## Requirements

- **FR‑1 Local plugin list.** A gateway's own configuration (its settings, and the environment, for
  container deployments) can list plugins, each with a name and an exact version. At start, the gateway
  installs the listed plugins it lacks. It does this before it starts any device, including the devices
  of its cached configuration, and whether or not the main server is reachable.
- **FR‑2 Local plugin command.** On the gateway machine, an operator can list, install and remove
  plugins with a command, without starting FUXA-B and without the main server. Listing shows each
  plugin's installed version and its last installation error. The command works the same on a gateway
  and on a server installation. On a server it doesn't record the plugin in the project store (unchanged
  limitation: use **Settings → Plugins** to share).
- **FR‑3 Offline sources.** A plugin can be installed without the public registry, from either:
  - (a) a package registry or mirror the operator configures, or
  - (b) package files placed in a folder on the gateway.

  When a package file for the requested name and version is in that folder, it's used first. These
  sources apply to every installation: the local list (FR‑1), the command (FR‑2) and the plugins the
  main server sends (spec 019).
- **FR‑4 Retry until installed.** A plugin of the local list or of the main server's list that's missing
  is installed again:
  - when the gateway starts,
  - when it reconnects to the main server, and
  - when it receives a configuration, even one with an unchanged revision.

  Repeated failures are spaced out, never more often than once a minute per plugin. A device whose
  plugin is missing starts once the plugin is installed, without restarting the gateway.
- **FR‑5 Cached plugin list.** The gateway keeps the main server's plugin list with its cached
  configuration. After a restart without the main server, it uses that list as in FR‑4.
- **FR‑6 Reported on the main server.** The gateway tells the main server which plugins it has and
  which failed to install, with the error. The main server shows this with the gateway's state and on
  the affected devices. An older main server ignores the report. An older gateway sends none.
- **FR‑7 Precedence.** When the local list and the main server's list name the same plugin at different
  versions, the local list wins and the difference is logged. An installed plugin is never replaced by
  another version automatically (as in spec 018).
- **FR‑8 Settings honoured.** The existing automatic-installation switch and time limit apply to FR‑1,
  FR‑3 and FR‑4. With automatic installation off, nothing is installed automatically. The command (FR‑2)
  still works, and missing plugins are still reported (FR‑6).
- **FR‑9 Safety.** A name or version that isn't a valid exact package name and version is refused
  before any installation, from every source: list, command, main server, or file name in the folder.
- **FR‑10 Docs.** HowTo-Gateway (local plugins, offline sites, image building), Settings, Known
  limitations, CHANGELOG, AGENTS notes.

## Acceptance criteria

- **AC‑1** Given a gateway with a local plugin list and no reachable main server, **when** it starts,
  **then** the listed plugins it lacks are installed before the devices of its cached configuration
  start. A plugin already installed isn't installed again.
- **AC‑2** Given the local command, **when** an operator lists, installs or removes a plugin with
  FUXA-B stopped, **then** the plugin folder changes accordingly and the list shows versions and the
  last errors. An invalid name or version is refused without running an installation.
- **AC‑3** Given a configured mirror, **when** a plugin is installed, **then** the mirror is used, not
  the public registry. Given a folder holding a package file for the requested name and version,
  **then** that file is installed with no network access.
- **AC‑4** Given a plugin whose installation failed, **when** the gateway restarts, reconnects or gets
  the same configuration again, **then** it tries again, at most once a minute per plugin. Once it
  succeeds, the devices that need it start without a gateway restart, and the other devices aren't
  restarted.
- **AC‑5** Given a cached configuration with a plugin list, **when** the gateway restarts without the
  main server, **then** the missing plugins of that list are installed (or reported) as in AC‑4.
- **AC‑6** Given a gateway lacking a plugin its devices need, **when** an administrator looks at the
  main server's gateway state, **then** the missing plugin and its error are shown. When the plugin is
  installed, it's no longer shown. An older gateway or main server works as before.
- **AC‑7** Given the same plugin at different versions in the local list and the main server's list,
  **then** the local version is installed and the difference is logged.
- **AC‑8** Given automatic installation off, **then** no installation runs except through the command,
  and missing plugins are still reported.
- **AC‑9** Full server suite (with PostgreSQL) and client tests green, client lint clean, client builds.
  Docs updated per FR‑10.

## Open questions

1. **FR‑6 display:** is a gateway-level list enough (Gateways / API keys view), or should each device
   also show "driver missing on gateway"? The draft says both.
2. **FR‑2 on a server:** should the command offer recording in the project store (shared like
   **Settings → Plugins**)? The draft says no, to keep the command independent of the store.
3. **FR‑3 (b):** is a folder of package files enough for air-gapped sites, or is an offline bundle of a
   plugin *with its dependencies* needed? Drivers like OPC UA pull many dependencies, which a single
   package file doesn't hold.
