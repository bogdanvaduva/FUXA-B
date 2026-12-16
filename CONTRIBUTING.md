# Contributing to bSCADA

Thank you for your interest in contributing to bSCADA!

We welcome improvements to both the codebase and the documentation.

---

# 💻 Contributing to the Code

## Requirements

- Node.js 22 LTS (recommended)
- npm

## Setup Development Environment

```bash
git clone https://github.com/<your-username>/bSCADA.git
cd bSCADA
```

### Backend
```bash
cd server
npm install
npm start
```

### Frontend
```bash
cd client
npm install
npm start
```

### Server tests
`npm test` in `server` (Node 22). The tests that need a database or Redis are skipped unless they are given one:

```bash
docker compose -f test/compose.postgres.yml up -d    # PostgreSQL project store tests
docker compose -f test/compose.redis.yml up -d       # scaled-mode bus tests (spec 021)
FUXA_TEST_PG=postgres://fuxa:fuxa@127.0.0.1:55432/fuxa FUXA_TEST_REDIS=redis://127.0.0.1:56379 npm test
```

The scaled-mode code is tested without Redis too: `test/helpers/memory-bus.js` runs the real bus over an in-memory
Redis (`hub.down()` / `hub.up()` simulate an outage), and `test/helpers/memory-control.js` the control plane of the
PostgreSQL store. `test/helpers/scale-cluster.js` starts several front servers and workers in one process
(`test/scale/cluster.test.js`): in memory always, and over real Redis and PostgreSQL when both variables are set.

### Docker image
To build and try the image locally, from the root of the checkout:

```bash
docker build -t bscada:local .
docker run --rm -p 1881:1881 bscada:local
```

Build arguments (`INSTALL_ODBC`, `NODE_SNAP`, `NODE_RED_VERSION`) are described in
[Installing and running](docs/Installing-and-Running.md). The published image `ghcr.io/bogdanvaduva/bscada` is built
by `.github/workflows/docker-publish.yml`.

### Load test
A change on the path of the live values, the history or the alarms should keep the stage 1 targets of spec 021.
`npm run loadtest` in `server` (`tools/loadtest`) plays simulated gateways and views against a running server and
writes `report.json` / `report.md` with a pass/fail verdict (exit code 0 pass, 1 fail, 2 generator overloaded,
3 error). Run it against a test server only: `--setup --replace-project` replaces its open project. The method and
the reference numbers are in `docs/Scaling-Benchmarks.md`.

### Coding standards
Please ensure you follow the coding standards used through-out the existing code base. Some basic rules include:
- Indent with 4-spaces, no tabs.
- Opening brace on same line as if/for/function and so on, closing brace on its own line.

### Version number
The version is `<major.minor.patch>-<commit number>`, where the commit number is the commit count of the
git checkout (`git rev-list --count HEAD`). Do not edit the number by hand:
- run from a git checkout, the server reports the version of the current commit;
- `npm run build` in `client` writes the version into `server/` and `client/package.json` (and
  `server/package-lock.json`) with the number of the next commit, the one the build is committed in;
- `node tools/version.js` prints the version, `--next` the version of the next commit, and `--write` writes it.

Without a full checkout (a Docker build, a shallow clone) the version already in `package.json` is used.
To change `major.minor.patch`, edit `server/package.json`; the number is added on the next build.

## 🚫 Do NOT Commit Build Artifacts

Please do NOT include generated or compiled files in Pull Requests.

Specifically:

- Do NOT commit frontend production builds (`/client/dist`)
- Do NOT commit generated Angular build output
- Do NOT commit compiled or temporary files
- Do NOT commit node_modules

Pull Requests must contain only source code and relevant changes.

---

# 📚 Contributing to the Documentation

Documentation source files are located in:

```markdown
/docs
```
The documentation site is built using MkDocs with the Material theme.

## Run Documentation Locally

Install dependencies:

```bash
pip install "mkdocs<2.0"
pip install mkdocs-material mkdocs-redirects
```

Start the local server:

```bash
mkdocs serve
```

Open:
```markdown
http://127.0.0.1:8000/bSCADA/
```

The site is published at `https://bogdanvaduva.github.io/bSCADA/`. Its old address (under the old name `FUXA-B`) is served by redirect
pages in the repository `bogdanvaduva.github.io`, made by `tools/docs-redirects` (see its README). Never create a
repository named `FUXA-B`: it would end GitHub's redirect of the renamed repository.

# 🔁 Pull Request Workflow
1. Fork the repository
2. Create a branch (git checkout -b feature/my-feature)
3. Make your changes
4. Commit clearly (git commit -m "Improve documentation for X")
5. Push your branch
6. Open a Pull Request

For major changes, please open an issue first to discuss the proposal.

---

# ✍ Writing Guidelines (Documentation)
- Use clear and technical language
- Keep sections well structured
- Use relative paths for images (e.g. images/example.png)
- Avoid linking to old Wiki pages

After approval, documentation changes are automatically deployed via GitHub Actions.