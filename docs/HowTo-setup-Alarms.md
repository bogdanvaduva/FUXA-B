# Alarms and notifications

An **alarm** watches one tag and tells the operators when its value is in a range that needs attention. Alarms are
checked by the server, so they work with no screen open. Active alarms appear in the alarm list of the views, where
operators acknowledge them; every change is kept in the alarm history. **Notifications** send the alarms to people who
aren't watching a screen, by e-mail or through a web service (Telegram, a chat or paging system).

## Add an alarm

Open **Automate → Alarms** in the editor and add an alarm.

![](images/setup-alarms.png)

1. **Name** and **Tag**: the tag the alarm watches.
2. **Levels.** Each alarm has up to four levels, each turned on separately, each with its own settings:

    | Level | Typical use |
    |---|---|
    | **High High** | Act now: the process is at its limit (tank about to overflow) |
    | **High** | Act soon: the value is outside its normal range |
    | **Low** | Watch: a minor deviation |
    | **Message** | Information for the operator, no action required (a pump started) |

3. For each level:

    | Setting | What it does |
    |---|---|
    | **Min** / **Max** | The alarm is active while the value is between Min and Max, both included. For "above 80" set Min 80 and Max to the top of the scale; for a digital signal set both to 1 |
    | **Time in Min-Max range (seconds)** | How long the value must stay in the range before the alarm becomes active. Stops a short spike from raising an alarm |
    | **Check interval (seconds)** | How often the condition is checked |
    | **Text** | What the operator reads in the alarm list. Say what is wrong and where ("Reservoir 2 level high") |
    | **Group** | A name to sort and filter alarms (an area, a machine) |
    | **Ack Mode** | How the alarm is acknowledged, see below |

    ![](images/fuxa-alarms.gif)

4. **Authorization** (optional): which users see the alarm and may acknowledge it.

### Acknowledgement

| Ack Mode | Behaviour |
|---|---|
| **Floating** | No acknowledgement. The alarm leaves the list as soon as the value is out of the range |
| **Ack by active Alarm allowed** | The operator can acknowledge while the alarm is still active or after it has cleared. An alarm that cleared without acknowledgement stays in the list until acknowledged |
| **Ack only by passive Alarm** | The operator can acknowledge only after the value has left the range. Use it when the operator must see the condition gone before confirming |

The history records when each alarm came, cleared and was acknowledged, and by whom.

## Show the alarms to the operators

The active alarms and the alarm history are shown from the header's alarm button or a menu entry, set in the layout:
see [UI Layout](HowTo-UI-Layout.md).

![The alarm definitions in Automate → Alarms](images/alarms-list.png)

![The active alarms in the runtime, opened from the header](images/alarms-runtime.png)

![](images/fuxa-alarms2.gif)

## Make an alarm act

Each level can run **actions** when it becomes active:

| Action | Use it to |
|---|---|
| **Show Popup** | Open a view as a popup in front of the operator |
| **Set View** | Switch the screens to a view (the overview of the faulty area) |
| **Set Value** | Write a value to a tag (stop a pump, switch a horn on) |
| **Run Script** | Run a server script ([Scripts](HowTo-configure-Script.md)) |
| **Show Message** | Show a short message on the screens |

![](images/fuxa-alarms3.gif)

Keep protective actions (stopping a machine) in the PLC: an alarm action runs only while the bSCADA server runs.

## Notifications

Open **Automate → Notifications** and add a notification:

| Setting | What it does |
|---|---|
| **Type** | **Alarms**: send when alarms of the chosen levels become active; **Access**: send on sign-in and sign-out; **Trigger** |
| **Receivers** | E-mail addresses separated by `;`, or a web address called for each message, with `${content}` where the text goes (for example `https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>&text=${content}`) |
| **Delay (min.)** | How long the alarm must stay active before the message is sent: a short alarm sends nothing |
| **Interval (min.)** | Send again at this interval while the alarm stays active; 0 sends once |
| **Mode** | Send for every new active alarm, or once per level |

For e-mail, set the mail server in **Settings → SMTP** (host, port, user, sender). A relay that accepts the server by
its address needs no user.

Check the server log when a message doesn't arrive: each sent or failed notification is logged
(`notificator.notify...`).

## Where the state and history are stored

The current alarm state and the alarm history are stored in the **project store** (the SQLite project file by
default, or the PostgreSQL schema), under the project they belong to. Switching the project storage carries them with
the project, and every server of a PostgreSQL store sees the same alarms. On the first start after an update from a
version with a local `alarms.fuxap.db` file, that file is copied once into the project store and is not used any more.
See [Project storage schema](storage-schema.md).

## Good practice

* Every alarm should mean "someone must do something". An alarm list that is always full is ignored.
* Use the time delay rather than wide ranges to suppress noise.
* Put an alarm on the connection status of every important device, so a frozen value doesn't hide a problem: the
  built-in `FUXA` server device has a status tag for each connection.
