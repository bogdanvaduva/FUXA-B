# Plan 026 — Repository, docs site, Docker image and desktop identity

Status: Approved 2026-12-16 by the project owner ("approved, use ghcr and the github.io redirect repo.
approve everything": PRD, plan, design and tasks approved in advance; owner-only steps and the
verification gate still wait for the owner).

## Parts

| Part | What changes | Decision |
|---|---|---|
| Repository | GitHub repository `bogdanvaduva/FUXA-B` renamed to `bogdanvaduva/bSCADA` by the owner. GitHub redirects git and web requests of the old name as long as no new repository takes the old name. | — |
| Docs site | The project Pages site moves with the repository to `/bSCADA/` (same `docs.yml` workflow). Old page addresses are served by redirect pages in a **user site** repository `bogdanvaduva/bogdanvaduva.github.io`, folder `FUXA-B/`, generated once from the built site. | ADR-001 |
| Docker image | One workflow publishes `ghcr.io/bogdanvaduva/bscada` (multi-arch) on a published release and by hand. The workflows that publish nothing are removed; the CI build check runs on `master`. | ADR-002 |
| Desktop identity | `appId`, npm name and the two folders the app keeps (Chromium profile, `config.json` folder) become bSCADA; the first start copies the old folders once. Replaces spec 025 ADR-003. | ADR-003 |
| Links and brand check | Every address the project gives switches to `bSCADA`; `client/test/brand.test.cjs` rejects `FUXA-B` addresses outside history. | — |

## Order

1. Desktop identity (no dependency on GitHub).
2. Docker workflow and install docs (the image name does not depend on the repository name; the
   owner is `bogdanvaduva` either way).
3. Redirect pages generator.
4. **Owner:** rename the repository, create the empty public `bogdanvaduva.github.io` repository,
   enable private vulnerability reporting.
5. Switch every link, push the redirect pages, push `master`; the owner runs the Docker workflow once
   and makes the GHCR package public.
6. Verify.

Links are switched only after the rename (step 5), so no published link points to an address that does
not exist yet.

## Risks

- Creating any repository named `FUXA-B` later would break GitHub's redirect of the old name
  (documented in the redirect repository's README and in CONTRIBUTING).
- A new GHCR package is private by default: the owner makes it public once (task says so).
- The renamed desktop app has a new `appId`, so Windows installs it next to the old FUXA app instead of
  over it: documented, with how to remove the old one.
- A copy of the profile while the old app is running could hit locked files: the copy goes to a
  temporary folder and is renamed only when it completed; otherwise the app starts with a fresh profile
  and logs why (the config and projects folders are unaffected: projects live in folders the user
  chose).
