
To add your Device and Tags open **Connect > Connections** from the editor Setup rail (left sidebar).

![](images/setup-connections.png)

Add and connect a **OPCUA** device.
![](images/fuxa-device.gif)

To add OPCUA Tags the device have to be connected.
![](images/fuxa-opcuatag.gif)

To add a **Modbus** connection you have to install the driver in **Plugins**
![](images/fuxa-modbus.gif)

**Modbus connection status**

The server reads the tags of a Modbus device at every polling (the **Polling** of the device, in ms), one request per
block of consecutive addresses of the same memory area (coils, digital inputs, input registers, holding registers).
The status of the device follows the result of these reads:

| Status | When | Tags |
|---|---|---|
| `connect-ok` (green) | the connection is open and at least one block was read in the last polling | updated at every polling |
| `connect-error` (red) | the connection could not be opened, or **every** block of a polling failed (PLC unreachable, port refused, timeout, wrong unit id) | keep the last value received, with its timestamp; nothing is sent until a read succeeds |
| `connect-off` | the device is disabled or stopped | no values |

When only some blocks fail (for example one address that does not exist in the PLC), the device stays
`connect-ok` and the tags of the other blocks keep updating. Each failed block is logged in the server log as
`'<device>' _readMemory error! <reason>` (for example `Port Not Open … ECONNREFUSED` or
`Timed out … ETIMEDOUT`). At start the log line `'<device>' data loaded (<n>)` gives the number of tags the
device reads.

To check a device that stays in error: the address and port of the device must be reachable from the server
(for example `Test-NetConnection <ip> -Port 502` on Windows), and the **Slave ID** must be the one the PLC or
gateway answers to.

A Modbus TCP connection waits up to 10 s for the device to accept it (or the device's **Timeout**, when that is
longer); the **Timeout** itself is the time limit of each read. A connection that fails is logged with its reason,
`'<device>' connect failed! <reason>` followed by `'<device>' connect error! <reason> (<attempt>)`, and is
tried again after 5, 10, 20 and then every 30 s. `TCP Connection Timed Out` means the device did not answer in
that time: it is off, unreachable from the server, or its port is blocked.

Add a **MQTT** connection and a topic subscription
![](images/fuxa-mqtt.gif)

Add a **WebAPI** connection and a Tag of the JSON result
![](images/fuxa-webapi.gif)

**SNMP**

Add a **SNMP** connection to read and write the objects of a SNMP agent (v1, v2c or v3), with MIB names, scan of the agent and traps.
See [HowTo SNMP](HowTo-SNMP.md).

**FuxaRemote**

Add a **FuxaRemote** connection to use the tags of another bSCADA server, started and configured on its own with its devices
(several bSCADA servers for many devices). See [HowTo Remote bSCADA](HowTo-Remote-FUXA.md).

**Tag list: value, timestamp, quality**

The tag list of a device (**Connect > Connections**, then the device) shows for each tag the **Value**, the
**Timestamp** of that value and, for some devices, the **Quality**, as the server sends them while the list is open.
These columns show live data only:

- a tag that has not received a value since the list was opened shows them empty;
- the **Timestamp** is the time of the last value the server read from the device. If it does not move, the
  device sends no new value: check the device status and the server log (see *Modbus connection status* above);
- sorting by these columns sorts by the live values;
- the live values are not part of the project: saving the project does not store them. Projects saved by
  earlier versions may contain a copy of the value and timestamp shown at the time of the save, in the tag;
  the list does not show that copy.

**Tag Options**

If you have any Tag types which don't have a defined data type you can set this. For example TIME data type is no a defined type, but the base data type is normally int64 or uint64 and the time is in milliseconds.

![image](https://github.com/user-attachments/assets/6fbbd718-2ab0-4bac-85dd-8f0339540ca5)

You can also under tag options use the scale script to do any data type conversions etc for example the data from TIME is an array of LOW and HIGH, we can create a simple script to grab the array element and return it as a number type. We can then just return the actual value for write if needed.

![image](https://github.com/user-attachments/assets/3acb42db-bfee-4eed-a385-e8fe264e7ddd)

**Important!** the script parameter must be called value as there is a filter to display relevant scripts for selection. Do not use comments in this script as they are not supported. 

Here is the read script which returns the array element

![image](https://github.com/user-attachments/assets/60b5ce2b-435b-4b18-bc4f-eb73e9fc5bd0)

Here is the write script returning the actual tag value

![image](https://github.com/user-attachments/assets/51cfad3f-9354-45e5-a0a5-206507d1ca93)

**Tag and device permissions**

Devices and tags can carry read/write permissions, with the same editor dialog used for gauges
(**Access** in the device property, and per tag in the tag list):

- in **groups mode**, `permission` is the 16-bit mask: bits 0-7 = write (enabled), bits 8-15 = read (show);
- in **roles mode**, `permissionRoles` lists the roles that may read (`show`) and write (`enabled`).

Empty means full access for everyone, administrators (groups `-1`/`255`, API keys) always pass, and
with security disabled (`secureEnabled: false`) permissions are not enforced. A **device** permission
applies by default only to the device operations themselves (enable/disable, reading/writing its
property, and scripts that take the whole device object); tick **apply to tags** (`permissionTags`) to
inherit it by all its tags — a tag's own permission then also has to pass, both rules must allow.

Enforced everywhere a value crosses to a user:

- **Realtime views**: at subscription the server computes each client's readable tags; denied tags
  are reported to the client (one notification listing them) and their values are never sent, in both
  broadcast modes. A denied write is rejected, the client resyncs the value and notifies the user.
- **History (DAQ)**: socket queries and `GET /api/daq` return denied tags empty and signal them
  (response header/field), which the client turns into the same notification.
- **Scripts**: a script started by a user runs with that user's tag permissions (`$getTag`, `$setTag`,
  `$getDevice`, device enable/property, historical reads are checked); scripts run by the system
  (scheduler, alarms) are not limited.
- **Recipes**: download checks write and upload checks read per entry, as the user who started them;
  denied entries fail with an explicit error, the others run.

Each running project (the open project and every `runtimeProjects` entry) has its own permission
index built from its devices, and saving a device updates it without a restart.
 