# ADR-002: Offline installation from a registry mirror or from bundles with their dependencies

Status: Accepted 2026-12-14.

## Context
Plant networks rarely reach the public npm registry. A plain `npm pack` file holds one package without its
dependencies (OPC UA pulls dozens), and native drivers build or download binaries during installation.

## Options
1. A registry mirror only (Verdaccio, Nexus, Artifactory). Fine where the site has one, useless otherwise.
2. A prepared npm cache folder with `--offline`. It holds the tarballs, but native packages still build or
   download their binaries at install time, which fails offline.
3. **A bundle: an npm tarball of the plugin whose `node_modules` holds its complete dependency tree,
   already installed (native binaries built) on a machine with the same platform.**

## Decision
* `settings.plugins.registry`: passed as `--registry` to every registry installation (option 1).
* Option 3, built by `npm run plugins -- pack <name> [--out <dir>]` on a machine with network access:
  * install `<name>@<version installed here>` in an empty temporary folder (same registry setting);
  * move the other packages of that tree into the plugin's own `node_modules` (`.bin` and npm's lock
    files left out) and list them in `bundleDependencies`;
  * remove `files` and `.npmignore` so built binaries are packed, and add the stamp
    `fuxaBundle: { platform, arch, modules, node }` to the plugin's `package.json`;
  * `npm pack --ignore-scripts` into the output folder, named as npm names it (`@scope/x` → `scope-x-1.0.0.tgz`).
* Installation looks for `<offlineDir>/<npm pack name>` first (default `offlineDir`: `<packageDir>/offline`):
  * a stamped bundle is checked against this machine (platform, arch, Node ABI `process.versions.modules`)
    and refused on a mismatch; it is installed with `--offline --ignore-scripts`;
  * an unstamped tarball is installed like a registry package (its dependencies may need the registry).
  * The path is written relative to the runtime folder (`file:../offline/…`): the file must stay there.
* `npm run plugins -- install --file <bundle>` copies the bundle into `offlineDir` and installs it.

## Spike (2026-12-14, npm 12.2, Node 22)
A bundle of `chalk@4.1.2` (5 dependencies) built this way installed with `--offline` and an empty npm
cache; a later registry install kept it, and `npm uninstall` removed it with its bundled dependencies.

## Consequences
* One bundle per platform (for example `linux-arm64` for a Raspberry Pi gateway, built on such a machine).
* Bundles are not verified beyond npm's integrity handling (PRD non-goal).
