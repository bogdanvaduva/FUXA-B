# Using the SCADA features

You have a [first project](Getting-Started.md) running on one server. This page shows the next steps a SCADA needs,
one feature at a time, each in a few minutes: reading devices in other networks through a gateway, running several
projects at once, editing with several engineers, and a second server that takes over. Each section ends with the
page that has the details.

Which of them you need, and why, is explained in [What each component does](Components.md); complete production
setups (service, Docker, HTTPS, PostgreSQL, backups) are in [Setup scenarios](Setup-Scenarios.md).

Several servers, high availability and changes shared between servers need the **PostgreSQL project store**: see
[Project and history in PostgreSQL](Setup-Scenarios.md#project-and-history-in-postgresql).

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

## Check that everything works

| Check | Where |
|---|---|
| Server role (active or standby) | `GET /api/ha/health`, or `GET /api/ha/status` as administrator |
| Connected gateways | `GET /api/gateways` |
| Running projects | `GET /api/runtimes` |
| Browsers per project | `GET /api/live/connections` |
| Problems | The server log: `server/_logs` |

The administrator calls need a signed-in administrator token or an API key (header `x-api-key`).
