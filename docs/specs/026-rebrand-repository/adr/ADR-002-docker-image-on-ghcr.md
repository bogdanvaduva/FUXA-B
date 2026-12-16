# ADR-002 — The Docker image is published to GHCR as `ghcr.io/bogdanvaduva/bscada`

Status: Accepted 2026-12-16 (project owner: "use ghcr").

## Context

The install docs point to upstream's `frangoteam/fuxa`, which has none of bSCADA's features. The
fork's image workflows publish nothing: `docker_image.yml`, `docker_rc.yml` and `docker_release.yml`
save an amd64 tar as a 7-day artifact, `docker-ghcr.yml` waits for a `main` branch that does not exist
and names the image `my-app`, `docker-ci.yml` also waits for `main` on push.

## Decision

- One workflow, `.github/workflows/docker-publish.yml`, builds the `Dockerfile` for
  `linux/amd64, linux/arm64, linux/arm/v7` (the platforms `docker_multiarch_check.yml` checks) and pushes
  `ghcr.io/<owner, lower case>/bscada`, logged in with `GITHUB_TOKEN` (`packages: write`). No other
  account or secret.
- Triggers: `release: published` (tags `X.Y.Z`, `X.Y`, `latest` from the release tag `vX.Y.Z`) and
  `workflow_dispatch` with an input `tag` (default `latest`).
- OCI labels (`docker/metadata-action`) link the package to the repository, so GHCR shows it there.
- `docker-ghcr.yml`, `docker_image.yml`, `docker_rc.yml`, `docker_release.yml` are removed;
  `docker-ci.yml` builds on pushes to `master` and pull requests (no push).
- The image's internal paths (`/usr/src/app/FUXA/...`) do not change (spec 025 ADR-001), so compose
  files and volumes keep working when only the image name changes.

## Consequences

- The first publish creates a **private** package; the owner sets it public once.
- Docs use `ghcr.io/bogdanvaduva/bscada:latest`.
