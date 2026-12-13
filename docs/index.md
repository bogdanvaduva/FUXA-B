## Welcome to FUXA-B

FUXA-B is a powerful **web-based** platform to rapidly build and deploy scalable SCADA, HMI, Dashboard and IIoT systems. It is an open-source fork of [FUXA](https://github.com/frangoteam/FUXA) by frangoteam, extended with enterprise features while keeping the same editor, runtime and project format.

!!! warning "Status: beta"
    FUXA-B is under active development. The fork-specific features (multi-project storage, gateways, role permissions, live multi-instance updates, and more) are still settling: configuration, behavior and storage formats may change between versions, and not every edge case is covered yet. Test before using it to control production processes, and keep backups of your projects and databases.

![](images/fuxa-editor.png)

With FUXA-B you can create modern process visualizations with individual designs for your machines and real-time data display, as well as control instruments of automated industrial plants. A Node.js runtime serves the editor and the client visualizations to any web browser.

## What FUXA-B adds

FUXA-B is compatible with FUXA projects and adds:

- **Single sign-on (OIDC)** - delegate the login to Keycloak, Microsoft Entra ID, Okta, Auth0, Authentik, Google, ... with group mapping and auto-provisioning. See [Single sign-on (OIDC)](oidc-security.md).
- **PostgreSQL project storage** - keep the whole project, including users and roles, in PostgreSQL with schema support, live switching, a backup when migrating and multi-instance `NOTIFY`. See [Project storage migration](storage-migration.md) and [Project storage schema](storage-schema.md).
- **Gateways** - backend-only FUXA-B instances that read the plant devices assigned to them in the project and forward the values to the main server; writes go back the same way. The gateway opens the connection, so the plant network needs no open inbound port. See [Gateways](HowTo-Gateway.md) and [Architecture and roadmap](Architecture.md).
- **Remote FUXA servers** - scale horizontally: a central FUXA-B mirrors the tags of many edge servers. See [Remote FUXA servers](HowTo-Remote-FUXA.md).
- **Repeater control** - repeat a template view once per item from a URL (JSON/CSV), a DAQ SQL query or the FUXA App/Project DB, with live tag values and a flexible layout. See [Repeater](HowTo-Repeater.md).
- **Node-RED integration** - bundled, with FUXA nodes for tags, alarms, views, scripts and events. See [Node-RED](HowTo-Node-Red.md).
- **Recipes, widgets and AR mode** - ready-made building blocks for production. See [Recipes](HowTo-Recipes.md), [Widgets](HowTo-Widgets.md) and [AR mode](ar-mode.md).

## User Interface

FUXA-B is composed of two views: the **editor** to design the project and the **view** to show the result of your visualization project to end users.

The editor includes a persistent Setup rail on the left for quick access to Views, Connections, Scripts, Settings and other project areas.

![](images/demo1.gif)

![](images/demo2.gif)

![](images/fuxa-home.png)

## Communication Protocols

The platform includes connectors to achieve direct communication with Siemens PLCs and OPC UA data sources:

- A client for OPC UA connectivity.
- S7 Protocol to communicate over Ethernet with Siemens CPU 200, 300, 400, 1200 and 1500.
- Modbus RTU/TCP, BACnet IP, MQTT, Ethernet/IP (Allen Bradley), WebAPI, ODBC, ADS (Beckhoff), MELSEC (Mitsubishi), Redis, SNMP (v1/v2c/v3 with traps), GPIO (Raspberry), WebCam and other FUXA servers (FuxaRemote).

## Cross-Platform Full-Stack

FUXA-B runs on Windows, Linux and macOS. The backend is developed with Node.js; the user interface is a scalable HTML5 web frontend developed with web technologies (HTML5, CSS, JavaScript, Angular, SVG), compatible with all recent browsers.

FUXA-B requires no runtime licences: build as many HMI projects as you need, at any size, without licensing the runtime environment.

## Get started

- [Installing and Running](Installing-and-Running.md)
- [Devices and Tags](HowTo-Devices-and-Tags.md)
- [Templates](HowTo-Templates.md)
- [Settings](Settings.md)
- [Architecture and roadmap](Architecture.md)
- [Tips and Tricks](Tips-and-Tricks.md)
