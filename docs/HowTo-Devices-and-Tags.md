
To add your Device and Tags open **Connect > Connections** from the editor Setup rail (left sidebar).

![](images/setup-connections.png)

Add and connect a **OPCUA** device.
![](images/fuxa-device.gif)

To add OPCUA Tags the device have to be connected.
![](images/fuxa-opcuatag.gif)

To add a **Modbus** connection you have to install the driver in **Plugins**
![](images/fuxa-modbus.gif)

A Modbus device is shown connected (green) only while its reads succeed. When every read of a polling fails
(PLC unreachable, port refused, timeout) it is shown in error and its tags keep the last value received until the
reads succeed again; the errors are in the server log (`_readMemory error!`).

Add a **MQTT** connection and a topic subscription
![](images/fuxa-mqtt.gif)

Add a **WebAPI** connection and a Tag of the JSON result
![](images/fuxa-webapi.gif)

**SNMP**

Add a **SNMP** connection to read and write the objects of a SNMP agent (v1, v2c or v3), with MIB names, scan of the agent and traps.
See [HowTo SNMP](HowTo-SNMP.md).

**FuxaRemote**

Add a **FuxaRemote** connection to use the tags of another FUXA server, started and configured on its own with its devices
(several FUXA servers for many devices). See [HowTo Remote FUXA](HowTo-Remote-FUXA.md).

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
 