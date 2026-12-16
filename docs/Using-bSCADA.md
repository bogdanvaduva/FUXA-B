# Using the SCADA features

bSCADA adds SCADA features to FUXA: one server holds many projects, gateways read devices in remote networks, several projects can run at once, engineers can edit together safely, and two or more servers can back each other up. This page shows how to start and how to use each feature. The details are in the linked pages. For the big picture, see [Architecture and roadmap](Architecture.md).

## First sign-in

Security is on by default (`secureEnabled: true`, `secureOnlyEditor: true`), so you need to sign in to open the editor. The views can be opened without signing in.

1. Start the server (see [Installing and Running](Installing-and-Running.md)) and open the editor at `http://localhost:1881/editor`.
2. Sign in with the default account:

    | User | Password |
    |---|---|
    | `admin` | `123456` |

3. **Change the password at once.** Open **Setup → Users**, edit `admin` and set a new password. Anyone who knows the default password can change your project.
4. In `server/_appdata/settings.js`, set your own `secretCode` (a long random text) and restart the server. The secret signs the sign-in tokens. With the project storage in PostgreSQL, the security settings and the secret are stored in the database and shared by every server on it (see [Settings](Settings.md#authentication)).

### The sign-in doesn't work

* **"Too many requests" or nothing happens.** The server limits the requests of each address: 100 sign-ins and 1000 API requests in 5 minutes. When the limit is reached, every request is refused, including a sign-in with the right password, until the 5 minutes are over. Wait 5 minutes or restart the server, then sign in again. You can see it in `server/_logs/api.log` (answers `429`). In development builds before the fix listed in the CHANGELOG, opening the editor without signing in could use up the limit by itself. The limits are `authRateLimitMax`, `apiRateLimitMax` and their `...WindowMs` in `settings.js`.
* **"You have no access to the running project".** The open project allows only some users, and this browser isn't signed in with one of them. Click the message to sign in, or give the project the permission "everyone" in the projects list.
* **"Invalid username/password".** The password was changed. The default password applies only to a new users store. To start over with the default account, stop the server, rename `server/_appdata/users.fuxap.db` (SQLite store) and start the server again: it creates `admin` / `123456` again. This removes all the other user accounts. With the PostgreSQL store, an administrator can set a new password in **Setup → Users**.

The default account is created only when the users store is empty: on the first start, or with a new PostgreSQL users store. Add one account per engineer and operator in **Setup → Users**. Give engineers the administrator group, because only administrators can edit projects. See [Settings](Settings.md#authentication) and [Single sign-on (OIDC)](oidc-security.md).

## Choose a setup

| You need | Use |
|---|---|
| One plant, one server | Nothing more: one server, the SQLite store (default). |
| Devices in a network the server can't reach (plant floor, NAT, firewall) | [Gateways](#read-devices-through-a-gateway) |
| Several projects (lines, buildings) on one server, all of them live | [Several projects running](#run-several-projects-at-once) |
| Several engineers editing the same project | [Editing together](#edit-together) (works out of the box) |
| No single point of failure | [High availability](#keep-running-when-a-server-fails) (needs PostgreSQL) |

Several servers, high availability and changes shared between servers need the **PostgreSQL project store**. See [Settings](Settings.md#project-storage) and [Project storage migration](storage-migration.md) to move an existing project.

Complete step-by-step setups for these and more cases (a plant server as a service or in Docker, HTTPS, panel PCs,
PostgreSQL, sites without internet, single sign-on, backups and updates) are in [Setup scenarios](Setup-Scenarios.md);
what each part does is in [What each component does](Components.md).

## Read devices through a gateway

A gateway is bSCADA without the editor and views. It reads the devices assigned to it and sends their values to the main server over one outgoing connection.

1. On the main server, create an API key in **Setup → API Keys**.
2. In the editor, open a device and type the gateway id (for example `plant-1`) in **Gateway**. Save.
3. On the gateway machine, start bSCADA:

    ```bash
    FUXA_ROLE=gateway FUXA_GATEWAY_ID=plant-1 \
    FUXA_GATEWAY_SERVER=https://scada.example.com \
    FUXA_GATEWAY_APIKEY=<api key> npm start
    ```

4. Check that it is connected: `GET /api/gateways` (administrator). The device values appear in the views as usual.

The gateway keeps reading while the main server is down. Details: [Gateways](HowTo-Gateway.md).

## Run several projects at once

The editor works on the **open** project. Other projects of the store can run at the same time, each with its own devices and history.

1. Create the projects in the editor (project menu → new project), then open the one you edit most often.
2. List the other projects in `server/_appdata/settings.js` and restart, or save the settings:

    ```js
    runtimeProjects: ['line-2', 'utilities'],
    ```

3. Open the views of a running project with `?project=<name>`, for example `http://localhost:1881/home?project=line-2`. Users see only the projects they have access to.
4. Check them: `GET /api/runtimes` (administrator) gives the state of each project.

Details: [Several projects running](HowTo-Project-Runtimes.md).

## Edit together

Nothing to set up. Each engineer signs in with their own account and opens the editor.

* **Who is editing what**: in the views list, an orange people icon after a view's name shows that someone else is editing it. Hover it to see who.
* **No lost work**: if someone else saved the same view, device, script, ... after you loaded it, your save is refused and a message offers to reload. Click it, then make your change again on top of theirs.
* **Opening another project** in the editor moves everyone to it; the others are asked to reload.

Details: [Editing together](HowTo-Editing-Together.md).

## Keep running when a server fails

Run two (or more) servers on the same PostgreSQL store. One is **active** and processes the project. The others wait on **standby** and take over within about 15 seconds.

1. On every server, use the same PostgreSQL store and the same open project.
2. Turn on high availability on every server, each with its own name:

    ```js
    ha: { enabled: true, node: 'scada-a', leaseSeconds: 15 },
    ```

3. Give the gateways all the server URLs: `FUXA_GATEWAY_SERVER=https://scada-a.example.com,https://scada-b.example.com`.
4. Put a load balancer in front of the servers, with a health check on `GET /api/ha/health`. It answers `200` on the active server and `503` on a standby.
5. Test it: stop the active server (`Ctrl+C` or `systemctl stop`). The other one answers `200` on `/api/ha/health` within a few seconds, and its log shows `ha: this server (...) is now active`.

Detailed steps (database, second server, files to copy, HAProxy, takeover tests, troubleshooting) and limits:
[High availability › Setup, step by step](HowTo-High-Availability.md#setup-step-by-step). To share the load over
several servers instead, see [Scaling out › Set up a cluster, step by step](HowTo-Scaling.md#set-up-a-cluster-step-by-step).

## Moving dialogs

Every dialog, in the editor and in the running views, can be moved out of the way of what it covers:

- hold its **title** (or, for a dialog without one, its top bar: the bar of the close button, the header, or the thin
  bar at the top of the date range picker and of the user information popup) and drag, with the mouse, a finger or a
  pen; the free edge of the dialog's frame, where there is one, works too;
- the content never moves a dialog: fields, lists, drawings, a view opened as a dialog and video keep their own use,
  and the close icon and buttons in a title just do their job;
- a dialog can't be lost: at least 48 px of it stays on screen, also when the window gets smaller;
- a dialog opens at its usual place every time; positions are not remembered.

## Check that everything works

| Check | Where |
|---|---|
| Server role (active or standby) | `GET /api/ha/health`, or `GET /api/ha/status` as administrator |
| Connected gateways | `GET /api/gateways` |
| Running projects | `GET /api/runtimes` |
| Browsers per project | `GET /api/live/connections` |
| Problems | The server log: `server/_logs` |

The administrator calls need a signed-in administrator token or an API key (header `x-api-key`).
