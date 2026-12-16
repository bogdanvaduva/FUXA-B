A bSCADA server can use other bSCADA servers as connections (**FuxaRemote**). Each remote bSCADA is started and
configured on its own, with its own devices, and the central bSCADA mirrors the remote tags you choose. This spreads
the devices over several servers (horizontal scaling): for example 100 edge bSCADA with 100 devices each, and one
central bSCADA with the views, alarms and history of the whole plant.

```
              central bSCADA  (views, alarms, scripts, DAQ)
              /       |        \
      FuxaRemote   FuxaRemote   FuxaRemote       one connection per edge bSCADA
          |            |            |
     edge bSCADA  edge bSCADA  edge bSCADA      each one polls its own devices
      (devices)    (devices)    (devices)       (Modbus, S7, OPC UA, ...)
```

All the device polling of a bSCADA runs in one Node.js process: splitting the devices over several servers keeps
each process light. The central bSCADA still receives every mirrored value, so mirror only the tags it needs.

To keep the device configuration on the central server instead, without an editor on the edge, use a
[gateway](HowTo-Gateway.md). See [Gateways and FuxaRemote](Architecture.md#gateways-and-fuxaremote) for a comparison.

**Prepare the remote bSCADA**

1. Install and start the bSCADA as usual (another computer, or the same one with another port and user directory:
   `npm start -- --port 1891 --userDir /opt/bscada-edge1`) and configure its devices and tags.
2. If its security is enabled (`secureEnabled`), create an API key from the editor Setup rail under **API Keys**. The key gives
   administrator rights on that bSCADA: keep it secret and give each central bSCADA its own key, so it can be disabled alone.

**Add the connection in the central bSCADA**

Add a Device in **Connections** and select **FuxaRemote**. In the device property set:

- **Remote bSCADA address**: the address of the remote server, for example `http://192.168.1.20:1881`
  (`http://` is added when missing, use `https://` behind a TLS proxy)
- **API key**: the key created on the remote bSCADA (empty when its security is disabled). It is stored in the device
  security store of the server, never in the project file: after importing a project you have to enter it again.
- **Timeout (ms)** of each request, and the **polling** interval

The device is connected when the remote bSCADA answers with the key; a wrong key is logged as
`unauthorized (401), check the API key`. After 3 polling errors in a row the values are cleared (`null`) and the
device reconnects.

**Tags**

Click **+** in the tags list of the connection: a dialog shows the devices of the remote bSCADA, expand one and
select its tags. Each selected tag becomes a tag of the connection named `<remote device>.<remote tag>`, with:

- the address set to the remote tag id, and the remote device id kept with it
- the type of the remote tag

The mirrored tags work as any other tag: views, alarms, scripts, DAQ history and the tag options (scale,
deadband) of the central bSCADA. Writing a mirrored tag (from a control, a script or the API) writes the remote tag.
The value of a remote tag whose device is disconnected is `null`.

The **FUXA Server** device of the remote bSCADA is in the list too: its connection status tags show the status of the
remote devices in the central bSCADA.

Only the tags that the remote server runs can be mirrored: device tags and FUXA Server tags. The tags of an
`internal` connection live in the browser of the remote bSCADA and are not available.

**Requests and limits**

Every polling reads all the mirrored tags of the connection with one request; writes are sent one by one. The REST
API of each bSCADA allows by default 1000 requests in 5 minutes for each client address (`apiRateLimitMax`,
`apiRateLimitWindowMs` in its settings): one connection polling every second uses 300 of them. With more
connections from the same central bSCADA to the same remote one, or many writes, raise the limit on the remote bSCADA.

Remote API used (on the remote bSCADA, header `x-api-key`):

| Request | Use |
|---|---|
| `POST /api/remote/values` `{ "ids": ["<tag id>", ...] }` | read many tag values, reply `[{ id, value, ts }]` (`value` null for unknown ids) |
| `GET /api/remote/browse` | the devices and tags (id, name, type), without the device settings |
| `POST /api/setTagValue` `{ "tags": [{ "id", "value" }] }` | write tag values |

A remote bSCADA of an older version (without `/api/remote/values`) is read with `GET /api/getTagValue`, 100 tags per
request; browsing its tags needs this version.
