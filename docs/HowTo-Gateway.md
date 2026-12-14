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
* **Backfill.** Values read while the gateway is disconnected are buffered and written to DAQ on reconnection, with their original timestamps — see [Backfill](#backfill).
* **Scale scripts and attributes.** Tag scale scripts run on the gateway, and OPC UA node attribute reads are forwarded to it — see [Scale scripts and node attributes](#scale-scripts-and-node-attributes).

Gateways are part of the move toward a multi-user SCADA; see [Architecture and roadmap](Architecture.md).

## Assign a device to a gateway

In the editor, open the device and type the gateway id in **Gateway**, for example `plant-1`. Leave it empty to let the main server read the device. The id may use letters, digits, `.`, `_` and `-`, up to 64 characters.

## Start a gateway

1. On the main server, create an **API key** (Setup → API Keys). The key is needed when the main server has security enabled (`secureEnabled`). Optionally set **Bound gateway** on the key to this gateway's id: the key is then accepted only for that gateway's connection, and is refused on the REST API. Keys without a binding work for any gateway, as before — bind one key per gateway so each can be disabled on its own.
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
    backfillMax: 10000,                         // samples buffered while disconnected (optional)
},
```

With Docker, use the same image and set the environment variables.

With [high availability](HowTo-High-Availability.md), give every server URL, as an array or separated by commas (`FUXA_GATEWAY_SERVER=https://a.example.com,https://b.example.com`). The gateway tries them in turn and stays connected to the active one. A standby server refuses it with code `4503`, and the gateway moves on to the next URL at once.

The gateway connects to `<server>/gateway` over WebSocket (`wss://` for an `https://` server). Behind a reverse proxy, forward WebSocket upgrades for that path, as you already do for `/socket.io`.

To list the connected gateways and the status of their devices, call `GET /api/gateways` as an admin.

**Plugins.** The drivers a gateway's devices need (OPC UA, S7, Modbus, BACnet, ...) come from the main server: with the device configuration it sends the plugin of each device type, at the version recorded in its project store (or the version installed on the main server when none is recorded). The gateway installs the ones it is missing, then starts those devices. The gateway's `plugins.autoInstall` and `plugins.installTimeout` settings apply as on a server (see [Settings](Settings.md#plugins-and-the-project-store)); a failed installation is logged and the device reports the error. An older main server sends no plugins: install them on the gateway by hand, as before.

## Connection loss

* **Gateway disconnected.** On the main server, the values of its devices turn to `null`, their status becomes `connect-error`, and writes to them fail. The gateway keeps reading and buffers the changes; when it reconnects, the buffered samples are backfilled into DAQ first, then all its current values follow as the snapshot.
* **Main server down.** The gateway keeps reading its devices (buffering for the backfill). It keeps the last configuration in `_appdata/gateway-config.json`, so it can also restart without the main server. That file holds the device credentials and is readable by its owner only.
* **Same id twice.** A second gateway that connects with an id already in use is refused.

## Backfill

While disconnected, the gateway keeps reading its devices and buffers the value changes it would have sent, up to `gateway.backfillMax` samples (default 10000, or `FUXA_GATEWAY_BACKFILL_MAX`). A *sample* is one changed tag value in a flush batch, so the bound covers roughly `backfillMax` changes — at a 250 ms batch with a few changing tags, hours of outage; raise it for plants with many fast tags. Beyond the bound the oldest samples are dropped and a warning is logged (`backfill buffer full`); the gateway keeps working.

The buffer is also appended to a local file (`gateway.backfillFile`, default `<workDir>/gateway-backfill.jsonl`, owner‑only), so a gateway *restart* doesn't lose it: on startup the samples are reloaded. The main server confirms each backfill chunk it receives, and the gateway removes a chunk from the file only once it is confirmed: samples sent just before the link drops are sent again on the next connection. The main server remembers the last 50000 backfill samples of each gateway (device, tag and timestamp) and drops the ones it already received, so DAQ doesn't store them twice. Before it stores a chunk it also asks DAQ which of the chunk's timestamps it already holds for each tag (one query per tag and chunk) and drops those, so a chunk sent again after the main server restarted, or after another server of a high-availability pair took over, is not stored twice either, as long as both servers write the same DAQ storage. If DAQ cannot be read at that moment, the samples are stored (at least once) and a warning is logged. With an older main server that sends no confirmations, the file is truncated right after sending. If the file cannot be written, the gateway logs one warning and buffers in memory only.

On reconnection the gateway sends the buffered samples first; the main server writes them to DAQ with their original timestamps, honoring each tag's DAQ settings (enabled/restored, changed‑only or interval — evaluated over the buffered sequence), and only then sends the snapshot of the current values. The live values in the views are never regressed by the backfill: it goes to DAQ only.

## Scale scripts and node attributes

* **Scale scripts** (`scaleReadFunction` / `scaleWriteFunction`) run on the gateway. The main server sends the gateway the scripts referenced by its devices' tags as part of the config (full script definitions, refreshed with every config change), and they execute locally with the same semantics as on the main server, composed with linear scaling and expressions exactly as for a locally read device. The device-backed system functions are available against the gateway's local devices (`$getTag`, `$setTag`, `$getTagId`, `$getDevice`, `$enableDevice`, `$getDeviceProperty`, `$setDeviceProperty`); the main-server-only ones are not (`$setView`, `$sendMessage`, the alarm functions, `$getHistoricalTags`, tag DAQ settings). A failing script behaves as on the main server: the unscaled value passes through and the error is logged.
* **Node attributes.** OPC UA node attribute reads are forwarded to the gateway like browse (OPC UA and BACnet browse already were). Attribute reads on other device types return the usual "not supported" error.

## API keys bound to a gateway

In Setup → API Keys, a key's optional **Bound gateway** field ties the key to one gateway id. The hub then accepts that key only from a connection presenting that id (a mismatch is refused with close code 4401 and logged); keys without a binding work for any gateway, as before. A bound key is the gateway's connection credential only: the REST API and the Node-RED editor refuse it (HTTP 403), so a key stored on an edge device does not give admin access to the main server. Keys without a binding still grant admin on the REST API, as every API key does. Recommended setup: one key per gateway, bound to its id, so a key can be disabled per gateway without touching the others.

## Projects that are not running

A gateway also reads the devices of projects that aren't running. Their values are used only by the projects that run on the main server: the open project and the ones in `runtimeProjects` (see [Several projects running at once](HowTo-Project-Runtimes.md)).
