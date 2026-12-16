# Scripts

Scripts are JavaScript functions for the logic the PLC doesn't do: a total over several stations, a sequence across
machines, a value fetched from a web service, a message to another system. Keep protection and fast interlocks in the
PLC: a script runs only while the bSCADA server runs, and its timing depends on the server's load.

## Create a script

Open **Automate → Scripts** in the editor and add a script.

![](images/setup-scripts.png)

1. **Name**: the name of the function.
2. **Parameters** (optional): each has a name and a type:

    | Type | What is passed |
    |---|---|
    | **Tag ID** | The id of a tag, to read or write it with `$getTag` / `$setTag` |
    | **Value** | A number, a string or an object |
    | **Chart lines** | The lines of a chart (an array), for scripts that fill a chart |

3. **Execute mode**:

    | Mode | Where it runs | Use it for |
    |---|---|---|
    | **Server** | On the server, also with no screen open | Process logic, calculations, integration |
    | **Client** | In the browser of the user who triggered it | Things that concern that screen only |

4. Write the body of the function.

![](images/fuxa-script.gif)

## When a script runs

* **From a view:** an [event](HowTo-configure-events.md) of a button or shape runs the script, with values for its
  parameters.
* **From an alarm:** the **Run Script** action of an alarm level ([Alarms](HowTo-setup-Alarms.md#make-an-alarm-act)),
  or a [scheduler](HowTo-Scheduler.md) event.
* **On its own (server scripts),** set in **Script scheduling**:

    | Type | Runs |
    |---|---|
    | **Loop with interval** | Every N seconds, as long as the server runs |
    | **Only on Start** | Once, when the project starts |
    | **Scheduling** | At set times: on chosen weekdays, or on a date |

* **From outside:** the REST API and [Node-RED](HowTo-Node-Red.md) can run a script.

## System functions

Inside a script you call bSCADA through system functions. The editor lists them (**System functions**) and inserts
them with their parameters. The main ones:

| Function | What it does |
|---|---|
| `$getTag(tagId)` / `$setTag(tagId, value)` | Read / write the current value of a tag |
| `$getTagId(name)` | Find a tag's id by its name |
| `$getHistoricalTags(...)` | Read the recorded history of tags |
| `$getTagDaqSettings` / `$setTagDaqSettings` | Read / change how a tag is recorded |
| `$getAlarms` / `$getAlarmsHistory` / `$ackAlarm` | Read the active alarms and their history, acknowledge an alarm |
| `$setView(name)` | Switch the screens to a view |
| `$sendMessage(address, subject, message)` | Send an e-mail (through **Settings → SMTP**) |
| `$enableDevice` / `$getDevice` / `$getDeviceProperty` / `$setDeviceProperty` | Turn a connection on or off, read or change its properties |

On a [gateway](HowTo-Gateway.md) only the tag scale scripts run, and the functions that need the main server
(`$setView`, alarms, history) are not available there.

**Who may run what.** **Authorization** on a script sets which users may run it from the views (empty: everyone).
Which system functions a client script may call for a user who is not an administrator is set per project in
**Access** (the system functions allowed in client views).

## Test a script

Open the **Test** tab, give values to the parameters and run it. `console.log` writes to the test console.

![](images/fuxa-script1.gif)

## Client scripts

A script in **Client** mode runs in the browser as its own function: it sees its parameters, the system functions,
`console` and the browser globals (`window`, `globalThis`), not the internal variables of bSCADA. Keep values shared
between scripts or runs on `globalThis`, as in the interval example below.

![](images/fuxa-script2.gif)

## Timers inside a script

If a script starts a timer with `setInterval`, every run of the script (also every test run) starts another one, and
they keep running until bSCADA restarts. Keep the timer's id and start it only once:

```js
if (typeof globalThis.myTimer === 'undefined') globalThis.myTimer = null;

if (!globalThis.myTimer) globalThis.myTimer = setInterval(myTimerFunction, 1000);

async function myTimerFunction() {
  // runs every second
}
```

For something that must run at an interval, prefer **Loop with interval** in the script's scheduling: the server
manages it.
