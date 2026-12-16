# Redirect pages for the old docs address

The docs site moved from `bogdanvaduva.github.io/FUXA-B/` to `bogdanvaduva.github.io/bSCADA/` when the
repository was renamed (spec 026, ADR-001). GitHub does not redirect a renamed repository's Pages site, so the
old addresses are served by the user site repository `bogdanvaduva/bogdanvaduva.github.io`.

`build.js` makes that repository's content from the built docs site:

```bash
python -m mkdocs build -d site
node tools/docs-redirects/build.js site ../bogdanvaduva.github.io
```

- `FUXA-B/<page>/index.html` for every page: sends the reader to the same page under `/bSCADA/`, query and
  `#anchor` kept (script, plus `meta refresh` and a canonical link without script). `Using-FUXA-B/` goes straight to
  `Using-bSCADA/`.
- `404.html`: any other `/FUXA-B/...` address goes to the same path under `/bSCADA/`, anything else to the docs home.
- `index.html` (the bare user site goes to the docs), `README.md`, `.nojekyll`.

The old addresses are a fixed set, so it is run once, at the move; run it again only to fix the pages themselves.
Never create a repository named `FUXA-B`: it would end GitHub's redirect of the renamed repository.

Tests: `client/test/docs-redirects.test.cjs`.
