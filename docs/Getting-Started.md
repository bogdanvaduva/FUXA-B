# First project

This tutorial takes you from an installed server to a working screen: you sign in, connect a device, draw a view with
live values, record a trend, add an alarm and give an operator an account. It takes about an hour. When you are done,
continue with [Using the SCADA features](Using-bSCADA.md) and choose a production setup in
[Setup scenarios](Setup-Scenarios.md).

You need a running server ([Installing and Running](Installing-and-Running.md); the quickest way is
[Try it on one computer](Setup-Scenarios.md#try-it-on-one-computer)). The server has two addresses:

* the **editor**, where you build the project: `http://localhost:1881/editor`;
* the **runtime views**, what operators see: `http://localhost:1881` (or `/home`).

## 1. Sign in

Security is on by default, so the editor asks for a sign-in; the views don't, until you change that.

1. Open `http://localhost:1881/editor`.
2. Sign in with the default account `admin` / `123456`.
3. **Change the password at once:** **Access → Users**, edit `admin`, set a new password. Anyone who knows the default
   password can change your project.
4. Set your own token secret: **Settings → System**, or `secretCode` in `_appdata/settings.js` (a long random text),
   then restart the server. The secret signs the sign-in tokens. With the project store in PostgreSQL the security
   settings and the secret are stored in the database and shared by every server on it
   ([Settings › Authentication](Settings.md#authentication)).

The default account is created only when the users store is empty: on the first start, or with a new PostgreSQL users
store.

![The sign-in dialog of the editor](images/signin.png)

### The sign-in doesn't work

* **"Too many requests" or nothing happens.** The server limits the requests of each address: 100 sign-ins and 1000
  API requests in 5 minutes. When the limit is reached, every request is refused, including a sign-in with the right
  password, until the 5 minutes are over. Wait 5 minutes or restart the server, then sign in again. You can see it in
  `_logs/api.log` (answers `429`). The limits are `authRateLimitMax`, `apiRateLimitMax` and their `...WindowMs` in
  `settings.js`.
* **"You have no access to the running project".** The open project allows only some users, and this browser isn't
  signed in with one of them. Click the message to sign in, or give the project the permission "everyone" in the
  projects list.
* **"Invalid username/password".** The password was changed. The default password applies only to a new users store.
  To start over with the default account, stop the server, rename `_appdata/users.fuxap.db` (SQLite store) and start
  the server again: it creates `admin` / `123456` again. This removes all the other user accounts. With the PostgreSQL
  store, another administrator can set a new password in **Access → Users**.

## 2. Connect a device and add tags

Open **Connect → Connections** and add a connection for your device: choose its type (Modbus, S7, OPC UA, MQTT, ...),
its address and its polling time. When it connects, its status turns green. Then add its **tags**: the values you
want to show, record or write (a level, a pump's run signal, a set point). For OPC UA and some other types you can
browse the device and pick the tags.

No device at hand? Add a connection of type **internal**: its tags live in bSCADA and you can set them from the view,
which is enough to try everything below.

![A connection's tags with their live values in Connect → Connections](images/connections-tags.png)

Details for each type: [Devices and Tags](HowTo-Devices-and-Tags.md); [ODBC](HowTo-ODBC.md) for SQL databases,
[SNMP](HowTo-SNMP.md) for network equipment.

![](images/demo1.gif)

## 3. Draw a view

1. **Design → Views**, **+**: name the view (for example `Overview`), type **Canvas/SVG**, and set the size of the
   screen it will be shown on.
2. Place an **Output** control and bind it to a tag: it shows the live value.
3. Place an **Input** or a **Switch** bound to a writable tag: the operator can change it.
4. Draw a tank or a pump from the shapes and bind it to a tag, so it changes colour or level with the value.

How to bind each control and shape: [Views and controls](HowTo-Views.md).

![](images/demo2.gif)

## 4. Set the start view and the menu

**Design → Layout**: choose the view that opens first, and add the menu entries (side menu or header) that lead to
your other views. See [UI Layout](HowTo-UI-Layout.md).

Open `http://localhost:1881` in another tab: you see your view with live values. Change a value in the editor's
device or on the PLC and watch it change.

![A runtime view with live values, the side menu and the header](images/runtime-home.png)

## 5. Record a trend

1. In **Connect → Connections**, open the tag's **Tag Options** and turn on **Registration Enabled**: the value is
   recorded on every change (**Save if changed**) or at the interval you set.
2. Add a **Chart** control to the view and add the tag to it.

The history is stored in SQLite on the server by default; for production choose the database in **Settings → DAQ
storage** (see [What each component does › History](Components.md#history)). See
[Chart Control](HowTo-Chart-Control.md); for figures computed from the history (an hourly average, minimum and
maximum) see its [sample report](HowTo-Chart-Control.md#sample-report-tank-level-per-hour-from-a-tags-history).

## 6. Add an alarm

**Automate → Alarms**, add an alarm on a tag: choose a level (High High, High, Low or Message), the range in which it
is active (for example Min 80, Max 100 for "level above 80"), a delay so a short spike doesn't trigger it, and a text.
Show the alarms to the operators with the alarm button in the header or a menu entry
([UI Layout](HowTo-UI-Layout.md)). Raise the value into the range: the alarm appears; acknowledge it. See
[Alarms](HowTo-setup-Alarms.md).

![An alarm on the tag Tank level: level High, active from 75 to 100](images/alarm-edit.png)

![The active alarms, opened from the header's alarm button in the runtime](images/alarms-runtime.png)

## 7. Give the operators an account

**Access → Users**, add a user for each operator, in the **operator** group (engineers who edit the project need the
**administrator** group). If operators must sign in to use the views, turn off *sign-in only for the editor* in
**Settings → System**. Sign in to the runtime view as the operator to check what they may do.

![Users and their groups in Access → Users](images/users.png)

## 8. Keep a copy

Export the project (**Save Project As…**) to keep a copy of what you built. See
[Working in the editor](Editor.md#projects).

## Next

* [Using the SCADA features](Using-bSCADA.md): gateways, several projects at once, editing together, a second server.
* [Setup scenarios](Setup-Scenarios.md): put it into production (service, Docker, HTTPS, PostgreSQL, backups).
* Automate: [Events](HowTo-configure-events.md), [Scripts](HowTo-configure-Script.md),
  [Scheduler](HowTo-Scheduler.md), [Recipes](HowTo-Recipes.md).
