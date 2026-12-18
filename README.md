![bSCADA logo](/client/src/favicon.ico)

# bSCADA — based on FUXA

**bSCADA** is a multi-user, web-based SCADA/HMI/Dashboard platform forked from [frangoteam/FUXA](https://github.com/frangoteam/FUXA). It keeps the upstream visualization/editor model and focuses on running it in shared environments: multiple users, multiple projects, role-based access, and centralized storage.

> **Status: beta.** bSCADA is under active development. The fork-specific features (multi-project storage, gateways, role permissions, live multi-instance updates, and more) are still settling: configuration, behavior and storage formats may change between versions, and not every edge case is covered yet. Test before using it to control production processes, and keep backups of your projects and databases.

> Upstream reference: [FUXA](https://github.com/frangoteam/FUXA) · [FUXA documentation](https://frangoteam.github.io/FUXA/)

**Documentation:** [bSCADA documentation](https://bogdanvaduva.github.io/bSCADA/) — installation, devices and tags, Repeater, project storage (SQLite/PostgreSQL), OIDC, scheduler, remote bSCADA servers and more.

## Why bSCADA

FUXA works very well for one person at one editor. bSCADA exists to make it work for many: many users, many projects, many servers, one shared store. The reason is less technical than it looks:

> “Moving from something that works for one to something that works for many is less a change of tools than a change of heart: it asks us to loosen our grip on what we made, trust others to carry it, and believe that what we build together can outlast what we guard alone.”

## Multi-user by design

bSCADA is built for teams, not just a single local editor:

- **User authentication & roles** - secure mode with local users, groups, and permission checks across editor/API actions.
- **Single sign-on (OpenID Connect)** - sign in with Keycloak, Microsoft Entra ID, Okta, Auth0, or any OIDC provider. IdP groups can be mapped to bSCADA roles.
- **Multi-project in one store** - all projects live in a single SQLite/PostgreSQL store, with project switching, create/copy/rename/delete, and active-project tracking.
- **Per-project permissions** - projects can be restricted by user groups/roles; project list and `?projectId=` scoped requests enforce access.
- **Shared project storage** - PostgreSQL project storage for centralized deployments, with automatic SQLite↔PostgreSQL copy/backup and migration tools.
- **Operational safety** - secrets are not returned by `GET /api/settings` or written to logs; editor menu is hidden when nobody is logged in.

## Key bSCADA features

In addition to upstream FUXA capabilities (Modbus, OPC UA, MQTT, Siemens S7, BACnet, Ethernet/IP, web editor, DAQ, alarms, scripts, dashboards), bSCADA adds:

- **Gateways** - start bSCADA with `FUXA_ROLE=gateway` as a backend-only reader: it reads the devices assigned to it in the main server's projects, forwards their values and carries out writes. It connects outbound, so the plant network needs no open inbound port. See [docs/HowTo-Gateway.md](docs/HowTo-Gateway.md) and the [architecture and roadmap](docs/Architecture.md).
- **Remote bSCADA servers** - connect other bSCADA instances as `FuxaRemote` devices for horizontal scaling; mirror selected tags through one central HMI.
- **Repeater control** - repeat a template view for every item from URL (JSON/CSV), DAQ SQL, or bSCADA App/Project DB, with live tag values and actions; DB lines can carry their own access permission, and the layout side menu itself can be fed from a data set.
- **Template parameters for a view** - a view declares its interface (parameters with a default value and a required flag) and a Panel instance fills each `@name` with a tag of any device, a fixed value or a Repeater item field; the template library inserts one with its interface already configured. FUXA has the Panel and the Repeater; bSCADA adds the named parameters, the declared interface and the library. See [Templates](docs/HowTo-Templates.md#31-panel-with-parameters).
- **Dynamic map locations** - create one map marker per Repeater data item, with live tag value, actions, and card/URL placeholders.
- **PostgreSQL DAQ storage** - store historian/tag data in PostgreSQL.
- **PostgreSQL project storage** - store the project in PostgreSQL; switch from editor (**Setup → Settings → Project storage**) or via settings.
- **Single-store schema upgrade** - old project DBs are detected at startup and migrated automatically; manual SQL scripts are also available.
- **Reverse proxies** - expose external HTTP services to views without CORS issues.
- **Template by URL (`tagName`)** - bind controls to a tag provided in the URL query.
- **Create alarms for a device** - generate alarms for all tags of a device in one action.

## Getting started

### Requirements

- [Node.js 22 LTS](https://nodejs.org/en/about/previous-releases) recommended
- npm

> Node.js 14 and older are not supported.

### Install from source

```bash
git clone https://github.com/bogdanvaduva/bSCADA.git
cd bSCADA/server
npm install
npm start
```

Open `http://localhost:1881` in a browser.

On Linux/Raspberry Pi, native dependencies may require build tools. If you don't need them, you can remove from `server/package.json` before install:
- `node-snap7` - Siemens S7
- `odbc` - external ODBC connectivity

### Docker

The bSCADA image is `ghcr.io/bogdanvaduva/bscada` (tags `latest`, `X.Y.Z` and `X.Y` of each release):

```bash
docker run -d -p 1881:1881 ghcr.io/bogdanvaduva/bscada:latest
```

The repository's `compose.yml` runs it with the data folders kept next to the file (`docker compose up -d`). Volumes and other options: [Installing and running](docs/Installing-and-Running.md).

## Configuration notes

### PostgreSQL project storage

Configure in `server/_appdata/settings.js`:

```js
storage: {
    type: 'postgres', // or 'sqlite'
    postgres: {
        host: 'localhost',
        port: 5432,
        database: 'fuxa',
        user: 'fuxa',
        password: '...',
        ssl: false,
        maxPoolSize: 10
    }
}
```

You can also switch storage from **Setup → Settings → Project storage**. See [docs/storage-migration.md](docs/storage-migration.md).

### OpenID Connect (SSO)

Enable secure mode and configure OIDC in `server/_appdata/settings.js`:

```js
secureEnabled: true,
oidc: {
    enabled: true,
    displayName: 'Company SSO',
    issuer: 'https://idp.example.com/realms/bscada',
    clientId: 'bscada',
    clientSecret: '<client secret>',
    redirectUri: 'https://bscada.example.com/api/auth/oidc/callback',
    groupsClaim: 'groups',
    groupsMapping: { 'bscada-engineers': 'engineer', 'bscada-admins': 'admin' },
    defaultRole: 'operator'
}
```

See [docs/oidc-security.md](docs/oidc-security.md).

## Development

### Debug

```bash
cd client
npm install
npm start
```

Run server/client in VS Code debug configuration: `Server & Client`.

### Build frontend

The server serves the built client from `client/dist`.

```bash
cd client
npm install
npx ng build --configuration production
```

### Server tests

```bash
cd server
npm test
```

The PostgreSQL tests (project storage, sync between instances, migrate-storage, reader logins) are
skipped unless `FUXA_TEST_PG` points to a database:

```bash
cd server
docker compose -f test/compose.postgres.yml up -d
FUXA_TEST_PG=postgres://fuxa:fuxa@127.0.0.1:55432/fuxa npm test
docker compose -f test/compose.postgres.yml down
```

The GitHub workflow `.github/workflows/server_tests.yml` runs them on every server change.

## Documentation

- Upstream FUXA docs: https://frangoteam.github.io/FUXA/
- Storage migration: [docs/storage-migration.md](docs/storage-migration.md)
- OIDC security: [docs/oidc-security.md](docs/oidc-security.md)
- Remote bSCADA: [docs/HowTo-Remote-FUXA.md](docs/HowTo-Remote-FUXA.md)
- Gateways: [docs/HowTo-Gateway.md](docs/HowTo-Gateway.md)
- Architecture and roadmap: [docs/Architecture.md](docs/Architecture.md)

## License

MIT. bSCADA is based on [FUXA](https://github.com/frangoteam/FUXA) by frangoteam.
