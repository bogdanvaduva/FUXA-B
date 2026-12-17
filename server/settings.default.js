
module.exports = {
    // Version to manage update
    version: 1.91,

    // Standard language (editor)
    language: 'en',

    // Hide the editor onboarding wizard when entering editor mode
    hideEditorOnboarding: false,

    // Per-section informational messages for editor areas
    editorSectionMessages: {
        hideDevicePluginsNotice: false
    },

    // The tcp port that the FUXA web server is listening on
    uiPort: process.env.PORT || 1881,

    // Used to identify a directory of logger
    // Default: '_logs'
    logDir: '_logs',

    // logApiLevel Configuration for Morgan Logging
    //
    // This configuration determines the format of logging by Morgan, indirectly acting as a 'level' of logging detail.
    // The setting influences which predefined format or custom function Morgan uses to log HTTP requests.
    //
    // Possible values for logApiLevel:
    // - 'dev': Colorful and concise output for development environments, showing the method, URL, status, response length, and response time.
    // - 'combined': Apache combined log format. Very detailed, suitable for production environments.
    // - 'common': Less detailed than 'combined', omitting the referrer and user-agent.
    // - 'short': Shorter format that includes the remote address and request details.
    // - 'tiny': Minimalist format, showing just the method, URL, status, response length, and response time.
	// - 'none': Completely disables HTTP request logging to clean the console for custom debugging scripts and reduce I/O overhead.
    //
    // Default Value:
    // - 'combined': By default, logApiLevel is set to 'combined', providing detailed logs suitable for thorough tracking and analysis.
    logApiLevel: 'tiny',

    // Used to storage Database like DAQ, User
    // Default: '_db'
    dbDir: '_db',

    // Project storage (views, devices, scripts, alarms, ...)
    // type: 'sqlite' (file _appdata/project.fuxap.db) | 'postgres' (database in storage.postgres)
    // The users and DAQ databases are not moved by this setting (the alarm state and history are in this storage).
    // To copy an existing project to PostgreSQL: npm run migrate-storage (see docs/storage-migration.md)
    // Default: 'sqlite'
    // Plugins recorded in the project store (docs/specs/018-plugins-in-project-store): the recorded plugins
    // this server is missing are installed at start and after a project storage switch (autoInstall),
    // each within installTimeout seconds.
    // registry: npm registry or mirror for plugin installations ('' = npm's own setting); offlineDir: folder of
    // plugin bundles used before the registry ('' = _pkg/offline), see docs/HowTo-Gateway.md (spec 020)
    plugins: {
        autoInstall: true,
        installTimeout: 300,
        registry: '',
        offlineDir: ''
    },

    storage: {
        type: 'sqlite',
        postgres: {
            host: 'localhost',
            port: 5432,
            database: 'fuxa',
            user: 'fuxa',
            password: '',
            ssl: false,             // true or the node-postgres ssl options ({ rejectUnauthorized: false, ca: ... })
            maxPoolSize: 10,
            // schema: 'fuxa',      // default 'public', created if not exist
            // connectionTimeout: 10000
            // Repeater 'FUXA Project DB (PostgreSQL)': a login with SELECT only on your own tables of this database
            // (never on the FUXA project tables, not superuser), see docs/storage-migration.md
            // reader: { user: 'fuxa_reader', password: '', statementTimeout: 30000 }
        }
    },

    // Role of this FUXA: 'server' (editor, projects, runtime) | 'gateway' (headless, reads only the devices
    // the main server assigns to it with the device 'Gateway' field, and pushes their values to it).
    // Environment: FUXA_ROLE, FUXA_GATEWAY_ID, FUXA_GATEWAY_SERVER, FUXA_GATEWAY_APIKEY (see docs/HowTo-Gateway.md)
    // Default: 'server'
    // role: 'server',
    // gateway: {
    //     id: 'plant-1',                          // the 'Gateway' value of the devices it reads
    //     server: 'https://scada.example.com',    // main server URL (with the base path, if any)
    //     apiKey: '',                             // API key created in the main server
    //     rejectUnauthorized: true,               // false: accept a self-signed certificate
    //     plugins: ['node-opcua@2.149.0'],        // installed at start, without the main server (FUXA_GATEWAY_PLUGINS)
    // },

    // DAQ Enabled
    // Default: true
    daqEnabled: true,

    // DAQ DB to Tokenizer the file and save in archive
    // Default: 24 Hours (1 Day), 0 is disabled only 1 DB file
    daqTokenizer: 24,

    // Devices: stale-read watchdog. A device that stays connected while its reads stop
    // advancing (e.g. a PLC that keeps the link open but times out every request) is
    // disconnected and reconnected with backoff, and quarantined (up to 5min) if it persists.
    // Not applied to OPC UA, MQTT, FUXA server and devices with polling disabled.
    // Default: false
    deviceStaleReadWatchdog: false,

    // Logs retention
    logs: {
        retention: 'none'
    },

    // Tags value to be broadcast,
    // if false will be send to frontend only the tags bind to current visualized views
    // if true all configured tags will be send to frontend
    broadcastAll: false,

    // Projects of the store that run in addition to the open one: their devices, DAQ and live values
    // (views opened with ?project=<name>). Names of projects, e.g. ['line-2', 'utilities']
    // See docs/HowTo-Project-Runtimes.md
    runtimeProjects: [],

    // High availability: several servers on one PostgreSQL project store, one active (it processes the
    // project), the others standby. node: unique name of this server (default <hostname>:<pid>);
    // leaseSeconds: takeover time. Env: FUXA_HA_ENABLED, FUXA_HA_NODE. See docs/HowTo-High-Availability.md
    ha: { enabled: false, node: '', leaseSeconds: 15 },

    // Live values to the views: changes are grouped for windowMs and sent as one message per view,
    // with the latest value of each tag (history, alarms and scripts still see every value).
    // windowMs: 0 sends every change at once. See docs/specs/021-horizontal-scaling
    liveValues: { windowMs: 100 },

    // History (DAQ) write queue: samples are written in batches. maxSamples: bound of the queue per
    // DAQ node (the oldest are dropped beyond it, counted in GET /api/scale/health); flushMs: write at
    // least this often; batchSize: write when this many samples are queued
    daqQueue: { maxSamples: 100000, flushMs: 500, batchSize: 5000 },

    // Scaled mode: one project spread over several servers (front servers and workers) with Redis
    // Streams and the PostgreSQL project store. role: 'front' | 'worker' | 'both' (env FUXA_ROLE);
    // node: unique name (env FUXA_NODE, default ha.node, then <hostname>:<port>). See docs/HowTo-Scaling.md
    scale: {
        enabled: false,
        role: 'both',
        node: '',
        redis: { url: 'redis://127.0.0.1:6379', sentinels: null, name: 'mymaster', password: '', tls: false, prefix: 'fuxa' },
        heartbeatMs: 2000,
        commandTimeoutMs: 5000,
        shardLeaseSeconds: 15,
        rebalanceMinIntervalSec: 60,
        streamMaxLen: { values: 100000, events: 10000, commands: 10000 }
    },

    // Load HMI views on demand in the frontend.
    // if false the whole project, including every view, is sent at startup
    // if true the startup project contains only view metadata and views are loaded when opened
    lazyViewLoading: false,

    // By default, server accepts connections on all IPv4 interfaces.
    // To listen on all IPv6 addresses, set uiHost to "::",
    // The following property can be used to listen on a specific interface. For
    // example, the following would only allow connections from the local machine.
    //uiHost: "127.0.0.1",

    // Sub-folder of the domain where the application is served, e.g. '/bscada' for https://example.com/bscada/
    // (behind a reverse proxy that forwards the path unchanged). Default: '' (domain root).
    // Can be overridden by the environment variable BASE_PATH or the command line option --basePath
    //basePath: '/bscada',

    // Reverse proxies to external HTTP services, to use them from the views without CORS.
    // A request to http://localhost:1881<path>/rest?query is forwarded to <target>/rest?query.
    // FUXA credentials (cookie, authorization, x-access-token) are not forwarded.
    // Optional: headers (added to each request), timeout (ms, default 30000),
    // rejectUnauthorized (false to accept self-signed https certificates).
    //proxies: [
    //    { path: '/gis', target: 'https://gis.example.com/gis' },
    //    { path: '/weather', target: 'http://10.0.0.5:8080', headers: { 'x-api-key': 'KEY' }, timeout: 10000 }
    //],

    // Used to identify a directory of static content
    // that should be served at http://localhost:1881/.
    // Default: '/client/dist'
    //httpStatic: '/usr/home/bscada/dist',

    // CORS (Cross-Origin Resource Sharing)
    // Used to enable CORS for all HTTP request
    // Please use exact origin urls for better and safe CORS (Wild Cards not Recommended)
    // "allowedOrigins": ["https://example.com", "https://dashboard.example.com"]
    // Default: ["http://localhost", "http://127.0.0.1", "http://192.168.*", "http://10.*"]
    "allowedOrigins": ["http://localhost", "http://127.0.0.1", "http://192.168.*", "http://10.*", "http://localhost:4200"],


    // The maximum size of HTTP request that will be accepted by the runtime api.
    // Default: 100mb
    //apiMaxLength: '100mb',

    // API rate limiting.
    // apiRateLimit* is intentionally generous for HMI/SCADA workloads and clients
    // behind the same proxy/NAT. authRateLimit* applies only to signin/refresh.
    apiRateLimitWindowMs: 5 * 60 * 1000,
    apiRateLimitMax: 1000,
    authRateLimitWindowMs: 5 * 60 * 1000,
    authRateLimitMax: 100,

    // Used to disable the server API used for Backend communication (Standalone application)
    // disable to use only the Editor
    //disableServer: false,

    // The following property can be used to enable HTTPS !NOT SUPPORTED NOW!
    // See http://nodejs.org/api/https.html#https_https_createserver_options_requestlistener
    // for details on its contents.
    // See the comment at the top of this file on how to load the `fs` module used by
    // this setting.
    //
    //https: {
    //    key: fs.readFileSync('privatekey.pem'),
    //    cert: fs.readFileSync('certificate.pem')
    //},

    // Used to enable security, authentication and authorization and crypt Token
    secureEnabled: true,
    //secretCode: '<set-a-strong-random-secret>',
    //tokenExpiresIn: '1h',  // '1h'=1hour, 60=60seconds, '1d'=1day
    //enableRefreshCookieAuth: false, // if true, use refresh token HttpOnly cookie flow
    //refreshTokenExpiresIn: '7d' // '7d'=7days, 12h=12hours, 3600=3600seconds
    // Restrict authentication to editor access only (runtime/views remain open)
    secureOnlyEditor: true,

    // OpenID Connect single sign-on (login with an external identity provider)
    // Requires secureEnabled: true and enableRefreshCookieAuth: true, FUXA does not start if misconfigured.
    // FUXA keeps issuing its own token: the IdP identity is mapped to a FUXA user (created on the first login).
    // See docs/oidc-security.md
    oidc: {
        enabled: false,
        displayName: 'SSO',
        issuer: '',                     // e.g. 'https://idp.example.com/realms/bscada'
        clientId: '',
        clientSecret: '',
        redirectUri: '',                // e.g. 'https://bscada.example.com/api/auth/oidc/callback'
        scope: 'openid profile email',
        usernameClaim: 'preferred_username',
        groupsClaim: '',                // e.g. 'groups', used with groupsMapping
        groupsMapping: {},              // e.g. { 'bscada-engineers': 'engineer', 'bscada-admins': 'admin' }
        autoProvisionUsers: true,
        defaultRole: 'operator',        // viewer, operator, engineer, supervisor, manager, administrator, admin, a bitmask, or a role with userRole
        linkExistingUsers: false,       // true: an IdP user can sign in as the existing local user with the same username
        syncGroupsOnLogin: false,
        tokenEndpointAuthMethod: 'client_secret_basic',     // or 'client_secret_post'
        clockTolerance: 60,
        postLoginRedirect: '/'
    },

    // Heartbeat interval in seconds (1-20)
    heartbeatIntervalSec: 10,

    // Charts and graphs fed by Repeater data (spec 028): at most these rows (100-1000000) and seconds (1-300)
    // per load; a longer query is stopped, a larger result is cut
    reportMaxRows: 10000,
    reportTimeoutSec: 15,

    // Enable GPIO in Raspberry
    // To enable only by Raspberry Host

    //Location to output webcam capture
    webcamSnapShotsDir: '_webcam_snapshots',
    //cleanup old snapshots Default false
    webcamSnapShotsCleanup: false,
    //snapshots retention in days
    webcamSnapShotsRetain: 7,

    swaggerEnabled: false,

    nodeRedEnabled: false,

    // Node-RED access mode: "secure" (auth required) or "legacy-open" (no auth)
    nodeRedAuthMode: "secure",

    // Node-RED: allow unsafe stdlib modules in functionGlobalContext
    // WARNING: Enabling this exposes modules like child_process/net to flows.
    nodeRedUnsafeModules: false,
}
