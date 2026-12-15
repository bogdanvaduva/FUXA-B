Server settings are located in 'server\\_appdata\settings.js' file. You have to restart the server after your change.

### From the editor
An administrator changes most settings in the editor: **Settings** (gear icon › Settings). The dialog fits every
screen, from a phone (320 px) to a desktop: fields go to the next line when there is no room, labels wrap, a long tab
scrolls inside the dialog with **OK** and **Cancel** kept in view, and the tab bar scrolls with its arrows.

| Tab | What | Saved with |
|---|---|---|
| System | language, port (read only), authentication and its token expiration, secret, sign-in only for the editor, **refresh-cookie sign-in** and its expiration, lazy view loading, broadcast, log full mode, groups or roles, Node-RED, Swagger | OK |
| Server | HTTP request log level, heartbeat, allowed origins (CORS), API and sign-in rate limits, history (DAQ) on/off and its file split, device stale-read watchdog, webcam snapshot clean-up, plugin install options (auto-install, time limit, registry, offline folder), Node-RED unsafe modules | its own **Save** |
| Single sign-on | every `oidc` option (below) | its own **Save** |
| SMTP, DAQ storage, Alarms, Logs | as before | OK |
| Project storage | switch, test, reader login | its buttons |
| Availability | high availability (on/off, node name, takeover time), projects that run in addition to the open one | its own **Save** |
| Scaling | scaled mode, Redis, cluster timing, live values, history queue ([Scaling out](HowTo-Scaling.md#from-the-editor)) | its own **Save** |

The **Server**, **Single sign-on** and **Availability** tabs (spec 023):

* save in the server's `mysettings.json`, in the section `serverSettings`, and the server reads them at its **next
  start**, over `settings.js`. Each tab lists the saved settings that wait for a restart. FUXA-B doesn't restart by
  itself: restart the service, the container or the app;
* check every value on the server too, and refuse a wrong one with a message under its field; nothing is saved then;
* never send the OIDC client secret to the browser: the field shows *(saved)*, an empty field keeps it, *Clear*
  removes it;
* accept single sign-on only when the whole configuration passes the start-up check (FUXA-B does not start with an
  invalid one); for the same reason **OK** refuses to turn the authentication or the refresh-cookie sign-in off while
  single sign-on is on (*Not saved: …*);
* show when the environment (`FUXA_HA_ENABLED`, `FUXA_HA_NODE`) overrides high availability, and that high
  availability needs the PostgreSQL project storage.

Values saved there win over `settings.js`. To go back to `settings.js` for all of them, remove `serverSettings` from
`mysettings.json` and restart. Copies of these keys at the top level of `mysettings.json`, written by older editors,
are not read. OK no longer applies the rate limits or the Node-RED unsafe modules to the running server (they were used
only at start anyway).

These stay in `settings.js` or the environment, because a wrong value makes the server unreachable or writes outside
its folders, and a browser couldn't repair it: `uiPort`, `uiHost`, `basePath`, `httpStatic`, `https`, `apiMaxLength`,
`disableServer`, `logDir`, `dbDir`, `webcamSnapShotsDir`; also the reverse proxies (`proxies`, their headers carry
service keys), the gateway role (`role`, `gateway`) and the project storage pool options.

Allowed origins: one per line, `*` for every site, `*` inside a host for a pattern (`http://192.168.*`). They are
the other web sites that may call this server from a browser; the editor and the views served by FUXA-B itself are
not affected. An empty list allows no other site.

### Authentication
To enable and config the authentication:

```
secureEnabled: true,            // enable or diasable
secureOnlyEditor: false,        // if true, sign-in is required only for the Editor and admin pages, values can be changed by anyone
secretCode: '<strong-random-secret>', // secret code to encode the token
tokenExpiresIn: '1h'            // token expiration delay '1h'=1hour, 60=60seconds, '1d'=1day
```

The default user ‘admin’ have the ‘123456’ as password, of course you can change it.

**With the project storage in PostgreSQL**, these settings go with the users: `secureEnabled`, `secureOnlyEditor`,
`userRole`, `tokenExpiresIn`, `enableRefreshCookieAuth`, `refreshTokenExpiresIn` and `secretCode` are stored in the
table `security_settings` of the storage schema, and every FUXA of the schema uses them:

* A FUXA that switches to (or starts on) a schema that has them applies them, over its own local ones.
* A schema that has none gets the settings of the first FUXA that uses it (a `secretCode` is generated if missing).
* A change saved in **Settings** on one FUXA applies to the others at once, without a restart. A new secret, or
  security turned on, signs everyone out.
* The sessions are valid on every FUXA of the schema (same secret).
* The request rate limits, Node-RED, HTTPS and single sign-on (OIDC) stay per server, in `mysettings.json`.
* To start over with this server's own settings (for example to turn security off and recover access), delete the
  row: `DELETE FROM <schema>.security_settings;`, set the settings in `mysettings.json`, and restart this FUXA: it
  stores them again.

With the SQLite users store, the settings stay in `mysettings.json` as before.

### Live updates and project access
The server runs one project at a time. A browser (view or editor) receives the live data of that project (tag values,
device status, alarms, scheduler and recipe progress, script console, "project changed" notifications) only if its
user may access the project, by the same rule as the project API: a project without permission is open to everyone,
otherwise the user must be in one of its groups (or have one of its roles with `userRole`); administrators always
have access. With `secureEnabled: false` every browser receives the live data, as before. With
`secureOnlyEditor: true` the views need no sign-in: every browser receives the live data of the running project,
whatever its permission. To restrict the views to the project's groups, turn `secureOnlyEditor` off.

* **No access**: a browser whose user may not access the running project shows a persistent message
  ("You have no access to the running project ...") and receives no live data of it. Its tag writes are answered
  as unauthorized and its history (DAQ) queries with an `unauthorized` error. With `secureOnlyEditor: false` this
  includes guests: a guest doesn't see the live values of a project restricted to some groups. A browser
  that isn't signed in can then click the message to sign in; after signing in with an account that may access the project, the live
  values are shown without reloading the page.
* **Project switch**: when an administrator opens another project, every connected browser is told which project now
  runs. Views reload it, the editor asks to reload. Browsers whose users may not access the new project get the
  no-access message.
* **Permission changes** apply at the next connection (page reload, sign-in) or the next project switch.
* The heartbeat still reaches every browser, so the connection state stays correct while there is no access.
* Scheduler set and toggle values now follow the tag subscriptions like device values: with `broadcastAll: false`
  a browser receives them only for the tags it shows.
* `GET /api/live/connections` (administrators) returns the connected browsers per project:
  `{ running: { id, name }, projects: [{ id, name, connections }], unattached, total }`, where `unattached` counts
  the browsers without access.

For developers, the socket.io message is `project-access { id, name, granted, reason? }` (`reason` is `forbidden`,
`unavailable` or `not-running`), sent after connecting and after every project switch. `project-changed` now also carries
`project: { id, name }`. See [Architecture](Architecture.md) and `docs/specs/001-project-live-updates`.

### Projects running at once
`runtimeProjects` (default `[]`) lists the projects of the store that run in addition to the open one: each reads its
own devices, records its own history and sends its live values to the views opened with `?project=<name>`. Alarms,
scripts, scheduler, recipes and reports run only for the open project. `GET /api/runtimes` (administrators) lists
them. See [Several projects running at once](HowTo-Project-Runtimes.md).

```js
runtimeProjects: ['line-2', 'utilities'],
```

From the editor: **Settings → Availability**, the projects of the store as check boxes (used from the next start).

### High availability
`ha` runs several servers on one PostgreSQL project store: one is active and processes the project, the others are on
standby and take over within `leaseSeconds` when it stops. `node` is the unique name of the server (default
`<hostname>:<pid>`). The environment variables `FUXA_HA_ENABLED=true` and `FUXA_HA_NODE` override the setting. It needs
`storage.type: 'postgres'`. See [High availability](HowTo-High-Availability.md).

```js
ha: { enabled: true, node: 'scada-a', leaseSeconds: 15 },
```

From the editor: **Settings → Availability** (used from the next start).

### Live values to the views
With `broadcastAll: false` (default) a changed value is sent only to the views that subscribed to its tag (and may
read it). `liveValues.windowMs` (default `100`) groups the changes: during the window the latest value of each tag
is kept, and each view then gets one message with the values of all devices. History, alarms and scripts still see
every value. `0` sends every change at once, as before.

```js
liveValues: { windowMs: 100 },
```

### History write queue
The history (DAQ) samples go through a queue per DAQ storage and are written in batches: every `daqQueue.flushMs`
(default 500 ms), or at once when `batchSize` samples (default 5000) are waiting. Live values, alarms and scripts
never wait for the history. When the database is slow or down, the queue holds up to `maxSamples` (default
100 000); beyond that the oldest samples are dropped, counted in `GET /api/scale/health` and logged at most once a
minute. A failed batch is kept and written when the database is back. On SQLite the samples are stored with their
own time (as on the other databases), and a burst no longer loses the samples that arrived while the previous write
was running.

```js
daqQueue: { maxSamples: 100000, flushMs: 500, batchSize: 5000 },
```

### Load and health
The health of a server is read by an administrator with `GET /api/scale/health`: values received and sent per
second, value delay to the views (p50/p95/p99), connected views, history queue length, dropped and written
history samples, event-loop delay and memory. `GET /api/scale/status` lists the servers (only this one without the
scaled mode). See [Horizontal scaling (spec 021)](specs/021-horizontal-scaling/prd.md).

### Scaled mode
`scale` spreads one project over front servers and workers sharing Redis and the PostgreSQL project store (off by
default). `scale.role` / `FUXA_ROLE` (`front`, `worker`, `both`) and `scale.node` / `FUXA_NODE` name
the server; `scale.redis` the Redis server or Sentinel. With it on, the server checks the store and Redis at start and
processes nothing until they answer. See [Scaling out](HowTo-Scaling.md).

An administrator sets `scale`, `liveValues` and `daqQueue` from the editor too: **Settings → Scaling** (spec 022).
They are saved in `mysettings.json` of that server and win over `settings.js`; the live-value window applies at
once, the rest at the next restart (the tab says so). `GET /api/settings` never contains the Redis passwords, and
its copy for users who aren't administrators has no `scale` at all. See
[Scaling out › From the editor](HowTo-Scaling.md#from-the-editor).

To measure a server before going live, run the load test from `server/`: `npm run loadtest -- --url
http://<server>:1881 --key <api key> --tags 30000 --devices 60 --gateways 4 --views 50 --subscribe 1000
--setup --replace-project` (on a test server: `--setup` replaces its open project). It writes `report.json` and
`report.md` with a pass/fail verdict. See [Scaling benchmarks](Scaling-Benchmarks.md) for the method and the
numbers measured.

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

The **alarm state and history** are stored in the same project storage (per project), in both SQLite and
PostgreSQL: a storage switch carries them with the project, and no separate alarm database file is used.
On the first start after an update, an existing `_appdata/alarms.fuxap.db` is copied once into the project
storage under the running project and then left untouched. See [Project storage schema](storage-schema.md).

The **schedulers** are stored the same way (per project, table `schedulerstate`): every server of a PostgreSQL
store sees the same schedulers, and an existing `_appdata/scheduler.db` is copied once under the running project
at the first start after an update, then left untouched.

### Plugins and the project store

The plugins installed in **Settings → Plugins** are recorded in the project storage (one list for the
whole store, shared by all its projects and by every server that uses it). A server that starts on
that storage installs the recorded plugins it is missing, at their recorded version, **before**
devices, alarms, scripts and the scheduler start and before the web server answers. A project
moved to another server therefore brings its drivers with it: the SQLite file `project.fuxap.db`
copied to another machine, a second or standby server on the same PostgreSQL store, a rebuilt server.

- The list changes only when a plugin is installed or removed in **Settings → Plugins**. On the
  first start after the update, the store's list is filled once with the plugins installed on that
  server. Plugins that come with FUXA-B itself are not recorded, and a package installed with `npm`
  by hand is not recorded either.
- Nothing is ever uninstalled because of the list. A plugin removed on one server stays installed
  on the others.
- A plugin installed at another version than the recorded one is kept, and the difference is logged.
- A failed installation (no network, registry error, build error, time limit) is logged, shown in
  **Settings → Plugins** under the plugin, and tried again at the next start; the server starts
  without that plugin and its devices report the error.
- Other servers of a PostgreSQL store install a newly recorded plugin while they run: the store
  notifies them (the same channel as project changes). A server that installs a plugin this way
  restarts its runtime when it runs the project, so the devices that need the new driver start. A
  server that lost its connection to the store checks the list again when it reconnects.
- A gateway gets the plugins its devices need from the main server, at the recorded version, and
  installs the missing ones before it starts those devices. It can also have a local list
  (`gateway.plugins`), install from a registry mirror or from offline bundles, and it tries a failed
  plugin again (see [Plugins on a gateway](HowTo-Gateway.md#plugins-on-a-gateway)).
- The plugins command `npm run plugins -- list | install <name>@<version> | install --file <bundle> |
  remove <name> | pack <name>` manages the plugins with FUXA-B stopped. It doesn't record anything in
  the project store.

**Switching the project storage** (Settings → Project storage, or `storage.type` changed in
`settings.js`) brings the plugins in line before the runtime starts again:

- *switch and copy project*: the plugins recorded in the old storage are added to the new one's
  list (versions already listed there are kept), then installed if missing;
- *use the project in the storage* or *new empty project*: the new storage's list is used as it is;
  its missing plugins are installed;
- the old storage's list is never changed. For example, switching from a SQLite storage without
  plugins to a PostgreSQL store that lists `node-opcua` installs `node-opcua` during the switch;
  switching back leaves it installed.

Settings (`_appdata/settings.js`):

```
plugins: {
    autoInstall: true,      // false: only log the recorded plugins this server is missing
    installTimeout: 300,    // seconds per plugin; npm is stopped at the limit
    registry: '',           // npm registry or mirror for every plugin installation ('' = npm's own setting)
    offlineDir: ''          // folder of offline plugin bundles, used before the registry ('' = _pkg/offline)
},
```

`registry` and `offlineDir` apply to every installation on that machine: from the project store's
list, **Settings → Plugins**, a gateway's lists and the plugins command. A bundle in `offlineDir` named
`<name>-<version>.tgz` (as `npm pack` names it) is installed without network access; build it with
`npm run plugins -- pack <name>` on a machine of the same platform (see
[Sites without internet access](HowTo-Gateway.md#sites-without-internet-access)). Failed installations
are kept in `_pkg/plugin-errors.json`.

Anyone who can write to the project storage can make the servers that use it install npm packages.
That is the same trust as the project scripts stored there, which run on the server. Turn
`autoInstall` off on sites where the storage is shared with less trusted writers.

### Element visibility by database function or view

Any element in a view can have its visibility decided by a **user-defined function in the project
database**, or by a **view or table of rule rows** (see below), evaluated per signed-in user (custom
functions on PostgreSQL; views and tables, and the default table-driven contract below, on both stores).
In the editor, select the element and, in the transform panel next to **Hide**, tick **Visibility by
function or view** and enter the name (optionally schema-qualified, e.g. `public.fuxa_element_visible`). When a view is opened, the server
calls the function with the signed-in user's identity and shows each bound element only if it returns
true. A bound element is never shown before its decision is known; if the function is missing or
fails, bound elements stay hidden and the failure is logged.

The function is yours — create it in the project database/schema, for example:

```sql
CREATE OR REPLACE FUNCTION public.fuxa_element_visible(
    p_username text, p_groups integer, p_roles text[],
    p_project text, p_view text, p_element text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE p_element
           WHEN 'pump_symbol' THEN p_username = 'operator' OR p_groups = -1
           ELSE true
         END;
$$;
```

Called with the session user name, numeric groups permission (`-1` for admin), role names,
the project name (`default` for the default project), the view id and the element id as designed
in the view; returning `NULL` counts as not visible. When a binding is present it replaces the
static Hide flag for that element.

An element that is not visible to the user is removed from the view when it opens: it is not
created, not bound to its tags and its content is not in the page. This is a display rule: to keep
the tag values themselves away from a user, use tag permissions.

**SQLite projects** cannot define SQL functions, so there the default table-driven contract below
is evaluated by FUXA-B itself (binding the function name `fuxa_element_visible`): create the same
`fuxa_element_visibility` table in the SQLite project file (`project.fuxap.db`, `visible` as
integer `1`/`0`) and the same grant/deny rules apply, including administrators always seeing. A
binding to a name that is neither this default nor a table or view of the SQLite file is ignored on
SQLite (the static Hide flag applies), and with the default name bound but no table, bound elements
stay hidden. Custom *functions* need the **PostgreSQL** project storage; views and tables (below)
work on both. See [Project storage schema](storage-schema.md).

**Default table-driven function.** Instead of encoding the rules in the function body, install this
default: visibility is granted by rows of `fuxa_element_visibility` (project, view, element, plus an
optional user name and/or role; `''` means "any"). Change the schema qualifier (`public`) if the
table and function live in another schema.

```sql
CREATE TABLE IF NOT EXISTS public.fuxa_element_visibility (
    project    text    NOT NULL DEFAULT 'default',
    view_id    text    NOT NULL,
    element_id text    NOT NULL,
    username   text    NOT NULL DEFAULT '',  -- '' = any user
    role       text    NOT NULL DEFAULT '',  -- '' = any roles
    visible    boolean NOT NULL,
    PRIMARY KEY (project, view_id, element_id, username, role)
);

CREATE OR REPLACE FUNCTION public.fuxa_element_visible(
    p_username text, p_groups integer, p_roles text[],
    p_project text, p_view text, p_element text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(p_groups = -1, false)          -- administrators always see the element
      OR (EXISTS (SELECT 1 FROM public.fuxa_element_visibility g
                  WHERE g.project = p_project AND g.view_id = p_view
                    AND g.element_id = p_element AND g.visible
                    AND (g.username = '' OR g.username = p_username)
                    AND (g.role = '' OR g.role = ANY (COALESCE(p_roles, '{}'))))
          AND NOT EXISTS (SELECT 1 FROM public.fuxa_element_visibility d
                  WHERE d.project = p_project AND d.view_id = p_view
                    AND d.element_id = p_element AND NOT d.visible
                    AND (d.username = '' OR d.username = p_username)
                    AND (d.role = '' OR d.role = ANY (COALESCE(p_roles, '{}')))));
$$;
```

The rule: administrators (`p_groups = -1`) always see the element. Everybody else sees it only when
a matching `visible = true` row exists and no matching `visible = false` row denies it — a deny wins
over a grant, so a specific user can be excluded from a role grant. A row with both `username` and
`role` set matches only that user with that role. Without any matching grant the element stays
hidden; add rows to show it (nothing is re-saved in FUXA-B, and a changed rule applies from the next
view load):

```sql
-- the 'operator' role may see the pump in view 'main' of the default project
INSERT INTO public.fuxa_element_visibility VALUES ('default', 'main', 'pump_symbol', '', 'operator', true);
-- alice (any role) may see the secret gauge; everybody else may not
INSERT INTO public.fuxa_element_visibility VALUES ('default', 'main', 'secret_gauge', 'alice', '', true);
-- ... except bob: the deny wins over his operator grant above
INSERT INTO public.fuxa_element_visibility VALUES ('default', 'main', 'pump_symbol', 'bob', '', false);
```

**Views and tables instead of a function (both stores).** The binding can also name a **view** (or a
table) of the project database, on SQLite and on PostgreSQL alike. The view returns *rule rows*;
FUXA-B reads the rows of the project, view and elements being opened and applies the rules of the
default contract above (administrators always see; otherwise a matching grant and no matching deny).
The rule can then be written once in SQL over any data in the project database, and the same project
works on both stores. The view must provide these columns (other columns are ignored):

| Column | Meaning |
|---|---|
| `project` | project name (`default` for the default project) |
| `view_id` | view id |
| `element_id` | element id as designed in the view |
| `username` | user name (exact case); `''` or `NULL` = any user |
| `role` | role name (role mode); `''` or `NULL` = any role |
| `visible` | `true` grants, `false` denies (deny wins); on SQLite `1`/`0` |
| `groups` (optional) | group bitmask: `0`, `''` or `NULL` = any; otherwise the row applies only to a user who has at least one of these groups (a user without groups, e.g. in role mode, never matches it) |

For example, a table of the integrator decides which users see the elements of each production line:

```sql
CREATE TABLE site_access (username text, line text, can_see integer);   -- boolean on PostgreSQL

CREATE VIEW site_visibility AS
  SELECT 'default' AS project, 'main' AS view_id, 'line_' || line AS element_id,
         username, '' AS role, can_see AS visible
    FROM site_access;
```

Bind the elements `line_a`, `line_b`, … to `site_visibility`. The same view works in the SQLite
project file and in the PostgreSQL schema. A changed row or view applies from the next view load.

How the name is resolved:

- **PostgreSQL**: a function with the name wins (exact case, as before); otherwise a table or view
  (also a materialized view) with the name, matched as PostgreSQL matches unquoted names (lower
  case), in the store's schema unless qualified. A name that is neither hides its elements.
- **SQLite**: `fuxa_element_visible` reads the table `fuxa_element_visibility` (above). Any other
  `name` or `main.name` is looked up as a table or view, ignoring case. A name that is neither (for
  example a PostgreSQL function name brought with the project, such as `public.my_fn`) is not
  evaluated: its elements follow the static Hide flag, and the server logs a warning once.
- A name must be a plain identifier, optionally schema-qualified. Anything else (quotes, spaces,
  `;`) is refused: its elements stay hidden and the refusal is logged.
- A view that exists but fails (a missing column, an error, on PostgreSQL the 5 s timeout) hides
  only the elements bound to it; the other bindings of the view are still decided. Both stores
  stop a view after 5 s: PostgreSQL with its statement timeout, SQLite by interrupting the query,
  which runs on a read-only connection of its own so the other queries of the project store are
  not held up.

**Groups on the default table.** The table `fuxa_element_visibility` may also carry the optional
`groups` column. On SQLite FUXA-B reads it. On PostgreSQL the default contract is your function:
update it to the body below to honour the column (or bind the table name itself, and FUXA-B applies
the same rules):

```sql
ALTER TABLE public.fuxa_element_visibility ADD COLUMN IF NOT EXISTS "groups" integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.fuxa_element_visible(
    p_username text, p_groups integer, p_roles text[],
    p_project text, p_view text, p_element text)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT COALESCE(p_groups = -1, false)
      OR (EXISTS (SELECT 1 FROM public.fuxa_element_visibility g
                  WHERE g.project = p_project AND g.view_id = p_view
                    AND g.element_id = p_element AND g.visible
                    AND (g.username = '' OR g.username = p_username)
                    AND (g.role = '' OR g.role = ANY (COALESCE(p_roles, '{}')))
                    AND (g."groups" = 0 OR (p_groups > 0 AND (g."groups" & p_groups) <> 0)))
          AND NOT EXISTS (SELECT 1 FROM public.fuxa_element_visibility d
                  WHERE d.project = p_project AND d.view_id = p_view
                    AND d.element_id = p_element AND NOT d.visible
                    AND (d.username = '' OR d.username = p_username)
                    AND (d.role = '' OR d.role = ANY (COALESCE(p_roles, '{}')))
                    AND (d."groups" = 0 OR (p_groups > 0 AND (d."groups" & p_groups) <> 0))));
$$;
```

### DAQ storage on the project's connection
With the project storage in PostgreSQL, the history (DAQ) can be recorded in the same database and schema. Select
**Settings → DAQ storage → PostgreSQL** and turn on **Use the project's connection**, then set only the **Table name**
(default `data`):

```
daqstore: {
    type: 'postgresql',
    useProjectConnection: true,
    tableName: 'data',
},
```

* The history uses the project storage's server, database, schema and login. After a project storage switch it is
  recorded in the new database.
* The option can be turned on only while the project storage is PostgreSQL. If the project storage is later switched
  to SQLite, the history is recorded in the local SQLite store (retention one year when none is set) until the
  project storage is PostgreSQL again. The settings dialog shows a warning meanwhile.
* The table name can't be one of the project's tables (`views`, `devices`, `users`, `roles`, `projects`, ...):
  saving it is refused.
* The history login is then the project login, so the Repeater DB lines on the history need a `reader` login (see
  below).
* The history already recorded elsewhere is not moved.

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
(the environment variables `FUXA_ROLE`, `FUXA_GATEWAY_ID`, `FUXA_GATEWAY_SERVER`, `FUXA_GATEWAY_APIKEY` and `FUXA_GATEWAY_PLUGINS` override them):

```
role: 'gateway',                // omit (or 'server') for a normal FUXA-B
gateway: {
    id: 'plant-1',              // the id typed in the device's Gateway field on the main server
    server: 'https://scada.example.com',   // the main server, with its base path if any
    apiKey: '<api key>',        // an API key of the main server (needed when it has secureEnabled)
    rejectUnauthorized: true,   // false: accept a self-signed certificate
    plugins: ['node-opcua@2.149.0'],   // installed at start, without the main server (name@version)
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
From the editor: **Settings → Single sign-on**, after turning on the authentication and the refresh-cookie sign-in in
**System** (see [From the editor](#from-the-editor)).
