# Data model 020

No database change. Files and messages:

## `<packageDir>/plugin-errors.json`
```json
{ "node-opcua": { "version": "2.149.0", "message": "npm install failed: ...", "time": "2026-12-14T10:00:00.000Z" } }
```

## `<packageDir>/offline/<scope-name>-<version>.tgz` (bundle)
An npm tarball; its `package/package.json` has `bundleDependencies: [names]` and
```json
"fuxaBundle": { "platform": "linux", "arch": "arm64", "modules": "127", "node": "22.23.3" }
```

## Gateway cache `gateway-config.json`
`{ gateway, rev, projects, plugins: [{ name, version }] }` (`plugins` new, absent in older caches).

## Health message (gateway → server)
```
health { t, items: [{ p, d, status, lastRead, error? }], plugins?: { installed: { name: version }, failed: [{ name, version, error, time }] } }
```

## `GET /api/gateways`
`[{ id, remote, version, connectedAt, ready, plugins: {...} | null, devices: [{ project, device, status, error }] }]`
