# Gateways

A **gateway** is FUXA-B started with the role `gateway`. It has no editor, no views and no web server. It reads the devices that the main server assigns to it, sends their values to the main server, and carries out the writes the main server sends back.

Use a gateway when the devices sit in a network the main server cannot reach, such as a plant floor, behind NAT or behind a firewall. The gateway opens the connection out to the main server, so the gateway's network needs no open inbound port.

```
 PLC / Modbus / OPC UA  ◀── gateway 'plant-1' ── wss ──▶  main server  ◀──  browsers
     (plant network)       reads, writes            (projects, editor, DAQ, alarms, scripts)
```

* **One reader per device.** Only the gateway named in the device reads it. The main server doesn't connect to that device, and it refuses values for the device from any other gateway.
* **Read and write.** Writes from views, scripts and the API go to the gateway, which writes the device.
* **Several projects.** One gateway serves the devices assigned to it in every project of the main server's store.
* **DAQ, alarms and scripts** stay on the main server. They see a gateway device like any other device.

Gateways are part of the move toward a multi-user SCADA; see [Architecture and roadmap](Architecture.md).

## Assign a device to a gateway

In the editor, open the device and type the gateway id in **Gateway**, for example `plant-1`. Leave it empty to let the main server read the device. The id may use letters, digits, `.`, `_` and `-`, up to 64 characters.

## Start a gateway

1. On the main server, create an **API key** (Setup → API Keys). The key is needed when the main server has security enabled (`secureEnabled`). Optionally set **Bound gateway** on the key to this gateway's id: the key is then accepted only for that gateway's connection (other API uses of the key are not affected). Keys without a binding work for any gateway, as before — bind one key per gateway so each can be disabled on its own.
2. Start FUXA-B on the gateway machine with the role `gateway`:

```bash
FUXA_ROLE=gateway \
FUXA_GATEWAY_ID=plant-1 \
FUXA_GATEWAY_SERVER=https://scada.example.com \
FUXA_GATEWAY_APIKEY=<api key> \
npm start
```

or in `_appdata/settings.js` of the gateway:

```js
role: 'gateway',
gateway: {
    id: 'plant-1',
    server: 'https://scada.example.com/fuxa',   // with the base path, if any
    apiKey: '<api key>',
    rejectUnauthorized: true,                   // false: accept a self-signed certificate
},
```

With Docker, use the same image and set the environment variables.

With [high availability](HowTo-High-Availability.md), give every server URL, as an array or separated by commas (`FUXA_GATEWAY_SERVER=https://a.example.com,https://b.example.com`). The gateway tries them in turn and stays connected to the active one. A standby server refuses it with code `4503`, and the gateway moves on to the next URL at once.

The gateway connects to `<server>/gateway` over WebSocket (`wss://` for an `https://` server). Behind a reverse proxy, forward WebSocket upgrades for that path, as you already do for `/socket.io`.

To list the connected gateways and the status of their devices, call `GET /api/gateways` as an admin.

## Connection loss

* **Gateway disconnected.** On the main server, the values of its devices turn to `null`, their status becomes `connect-error`, and writes to them fail. When the gateway reconnects, it sends all its current values.
* **Main server down.** The gateway keeps reading its devices. It keeps the last configuration in `_appdata/gateway-config.json`, so it can also restart without the main server. That file holds the device credentials and is readable by its owner only.
* **Same id twice.** A second gateway that connects with an id already in use is refused.

## Backfill, scale scripts and attributes

* **Backfill.** While disconnected, the gateway keeps reading and buffers the value changes (in memory, up to `gateway.backfillMax` samples, default 10000; the oldest are dropped beyond it and a warning is logged). On reconnection the buffered samples are sent first and written to DAQ on the main server with their original timestamps — no gap — then the snapshot sets the live values. A gateway *restart* loses the buffer.
* **Scale scripts.** Tag scale scripts (`scaleReadFunction` / `scaleWriteFunction`) run on the gateway: the main server sends the gateway the scripts its devices reference, and they execute locally with the same semantics as on the main server. Scripts that use system functions (`$getTag`, `$setTag`, …) are not supported on a gateway — scaling scripts should work from their parameters only.
* **Node attributes.** The main server forwards OPC UA node attribute reads to the gateway as well as OPC UA and BACnet browse.
* A gateway also reads the devices of projects that aren't running. Their values are used only by the projects that run on the main server: the open project and the ones in `runtimeProjects` (see [Several projects running at once](HowTo-Project-Runtimes.md)).
