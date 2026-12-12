Server settings are located in 'server\\_appdata\settings.js' file. You have to restart the server after your change.

### Authentication
To enable and config the authentication:

```
secureEnabled: true,            // enable or diasable
secureOnlyEditor: false,        // if true, sign-in is required only for the Editor and admin pages, values can be changed by anyone
secretCode: '<strong-random-secret>', // secret code to encode the token
tokenExpiresIn: '1h'            // token expiration delay '1h'=1hour, 60=60seconds, '1d'=1day
```

The default user ‘admin’ have the ‘123456’ as password, of course you can change it.

### Project storage
The project (views, devices, scripts, alarms, ...) is saved by default in the SQLite file `_appdata/project.fuxap.db`.
To save it in a PostgreSQL database:

```
storage: {
    type: 'postgres',           // 'sqlite' (default) | 'postgres'
    postgres: {
        host: 'localhost',
        port: 5432,
        database: 'fuxa',
        user: 'fuxa',
        password: '',
        ssl: false,             // or the node-postgres ssl options
        maxPoolSize: 10,
        // schema: 'fuxa',      // default public
    }
},
```

The storage can also be switched from the editor Setup rail (**Settings → Project storage**): the project is copied to the new storage automatically, both ways. See [Project storage migration](storage-migration.md).

### DAQ storage SQL queries (PostgreSQL)
A Repeater DB line on a PostgreSQL DAQ storage runs read-only, one statement, with a timeout, and is refused when the
DAQ login is a superuser or can read the project tables. Give the queries their own login:

```
daqstore: {
    type: 'postgreSQL',
    // url, database, schema, credentials ...
    reader: { user: 'fuxa_daq_reader', password: '...', statementTimeout: 30000 },
},
```

See [Repeater queries on the project database](storage-migration.md#repeater-queries-on-the-project-database).

### Gateway role
Start FUXA-B as a backend-only gateway that reads the devices assigned to it on a main server. Settings of the gateway machine
(the environment variables `FUXA_ROLE`, `FUXA_GATEWAY_ID`, `FUXA_GATEWAY_SERVER` and `FUXA_GATEWAY_APIKEY` override them):

```
role: 'gateway',                // omit (or 'server') for a normal FUXA-B
gateway: {
    id: 'plant-1',              // the id typed in the device's Gateway field on the main server
    server: 'https://scada.example.com',   // the main server, with its base path if any
    apiKey: '<api key>',        // an API key of the main server (needed when it has secureEnabled)
    rejectUnauthorized: true,   // false: accept a self-signed certificate
},
```

The main server needs no setting: it accepts gateways at `<basePath>/gateway`. See [Gateways](HowTo-Gateway.md).

### Single sign-on (OpenID Connect)
Sign in with an external identity provider (Keycloak, Entra ID, Okta, ...). Requires `secureEnabled: true` and `enableRefreshCookieAuth: true`.

```
oidc: {
    enabled: true,
    displayName: 'Company SSO',
    issuer: 'https://idp.example.com/realms/fuxa',
    clientId: 'fuxa',
    clientSecret: '<client secret>',
    redirectUri: 'https://fuxa.example.com/api/auth/oidc/callback',
    defaultRole: 'operator',
},
```

All the options, the user mapping and the security notes: [OpenID Connect single sign-on](oidc-security.md).
