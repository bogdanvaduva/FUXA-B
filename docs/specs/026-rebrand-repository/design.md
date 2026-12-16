# Design 026 — Repository, docs site, Docker image and desktop identity

Status: Approved 2026-12-16 in advance by the project owner ("approve everything").

## 1. Desktop identity (ADR-003)

### `app/electron/migrate-profile.js` (new, CommonJS, no Electron dependency)

```js
const SKIP = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
              'ShaderCache', 'GrShaderCache', 'Crashpad', 'lockfile'];   // + names starting with "Singleton"
function migrateFolder(oldDir, newDir, { skip = SKIP, log = console } = {}) → 'exists' | 'no-old' | 'copied' | 'failed'
```

- `fs.existsSync(newDir)` → `'exists'`; `!fs.existsSync(oldDir)` → `'no-old'`.
- `tmp = newDir + '.migrating'`; remove a leftover `tmp`; `fs.cpSync(oldDir, tmp, { recursive: true,
  filter })` where `filter` drops a path whose base name is in `skip` or starts with `Singleton`;
  `fs.renameSync(tmp, newDir)` → `'copied'`.
- Any error: `fs.rmSync(tmp, { recursive: true, force: true })`, `log.warn(...)`, `'failed'`.

### `app/electron/main.js`

```js
const { migrateFolder } = require('./migrate-profile');
// spec 026 ADR-003: bSCADA folders; the first start copies those of the FUXA-named app once
const appDataDir = app.getPath('appData');
const profileDir = path.join(appDataDir, app.isPackaged ? 'bSCADA' : 'bscada');
migrateFolder(path.join(appDataDir, app.isPackaged ? 'FUXA' : 'fuxa'), profileDir);
app.setPath('userData', profileDir);
...
const configDir = path.join(appData, 'bscada-app');
migrateFolder(path.join(appData, 'fuxa-app'), configDir);
```

Both run at module load, before `whenReady`. Default project folder `bSCADA-Project`.

### `app/electron/package.json`

`"name": "bscada"`, `build.appId` `com.bogdanvaduva.bscada`, `build.files` + `"migrate-profile.js"`,
`author` `Bogdan Vaduva` (as client / server). `package-lock.json` name updated.

### Test `client/test/desktop-migrate.test.cjs`

Temp folders: copies (with a nested file, skipping `Cache/` and `SingletonLock`), `exists` leaves newer
data untouched on a second call, `no-old`, `failed` (old path is a file → copy error) leaves no
`.migrating` folder, old folder unchanged. Static: `main.js` calls `migrateFolder` for both folders
before `setPath` / before `whenReady`; `build.files` lists the module.

## 2. Docker image (ADR-002)

`.github/workflows/docker-publish.yml`:

```yaml
name: Publish Docker image
on:
  release: { types: [published] }
  workflow_dispatch:
    inputs:
      tag: { description: Image tag, default: latest, required: true }
permissions: { contents: read, packages: write }
jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-qemu-action@v3
      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3   # ghcr.io, github.actor, GITHUB_TOKEN
      - id: meta
        uses: docker/metadata-action@v5
        with:
          images: ghcr.io/${{ github.repository_owner }}/bscada
          tags: |
            type=semver,pattern={{version}},enable=${{ github.event_name == 'release' }}
            type=semver,pattern={{major}}.{{minor}},enable=${{ github.event_name == 'release' }}
            type=raw,value=latest,enable=${{ github.event_name == 'release' }}
            type=raw,value=${{ inputs.tag }},enable=${{ github.event_name == 'workflow_dispatch' }}
          labels: org.opencontainers.image.title=bSCADA
      - uses: docker/build-push-action@v6   # platforms linux/amd64,linux/arm64,linux/arm/v7, push true, gha cache
```

`github.repository_owner` is lower case already (`bogdanvaduva`); the workflow lower-cases it anyway
(`${OWNER,,}` step output) so a fork with capitals works.

Removed: `docker-ghcr.yml`, `docker_image.yml`, `docker_rc.yml`, `docker_release.yml`. `docker-ci.yml`:
`branches: [master]`.

Docs: `Installing-and-Running.md` (compose `image:`, `docker pull/run`, volumes line, base path),
`HowTo-Node-Red.md` (`FUXA_IMAGE` build arg default and example → bscada image; the arg name is a
technical name and stays). The npm section is replaced by "bSCADA is not published to npm; the
`@frangoteam/fuxa` packages are upstream FUXA without bSCADA's features".

## 3. Redirect pages (ADR-001)

`tools/docs-redirects/build.js <siteDir> <outDir> [--from FUXA-B] [--to bSCADA] [--host https://bogdanvaduva.github.io]`

- For every `index.html` under `siteDir` (relative dir `d`, `''` for the home page), write
  `outDir/<from>/<d>/index.html` redirecting to `<host>/<to>/<target>`; target = `d`, except the
  mkdocs-redirects page `Using-FUXA-B/` → `Using-bSCADA/` (from `--map Using-FUXA-B/=Using-bSCADA/`,
  default as given).
- Writes `outDir/404.html` (script: `/<from>/rest` → `/<to>/rest` + search + hash; anything else →
  `/<to>/`), `outDir/index.html` (→ `/<to>/`), `outDir/README.md` (what this repository is, never
  create a repository named `<from>`), `outDir/.nojekyll`.
- Page template: `<meta http-equiv="refresh" content="0; url=TARGET">`, `<link rel="canonical"
  href="TARGET">`, `<script>location.replace(TARGET + location.search + location.hash)</script>`, a
  visible link. Exported `redirectPage(target)`, `targetFor(dir, map)`, `build(opts)` for tests.

Test `client/test/docs-redirects.test.cjs`: from a fake site tree, the stubs, targets, the map, the
anchor kept, the 404 rule for `/FUXA-B/x/y` and for other paths.

## 4. Switching the links (after the owner's rename)

Every address in §5 of `data-model.md` → `bSCADA`. `git remote set-url origin
https://github.com/bogdanvaduva/bSCADA.git`. Client change (Help link) → Build commit.

Brand test: drop the allowed matches for the repository, site and raw links and `cd FUXA-B/server`;
allowed files add `docs/specs/026-rebrand-repository/` and `tools/docs-redirects/`; spec 025's
protected `"name": "fuxa"` / `com.frangoteam.fuxa` and the `setPath` pin test are replaced by the
ADR-003 checks; new test: the README, mkdocs `site_url` / `repo_url` and both package.json
`repository.url` point to `bogdanvaduva/bSCADA`.

## 5. Docs

CHANGELOG Unreleased; `Installing-and-Running.md` (Docker, desktop: side by side install, the folders,
removing the old app); `index.md` Known limitations entry; `Code-Architecture.md` "Names that stay
fuxa" (desktop moved out, addresses); CONTRIBUTING (redirect repository warning, docs preview
`/bSCADA/`); AGENTS.md brand rule (local).
