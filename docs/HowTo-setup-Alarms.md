To configure alarms open **Automate > Alarms** from the editor Setup rail (left sidebar).

![](images/setup-alarms.png)

An alarm ist bind to one Tag to whitch can you define 4 types of conditions for respective levels (High High, High, Low and Message).

![](images/fuxa-alarms.gif)

The active alarms and the history can be displayed by configuring the view from the menu or the button on the header. [**Layout settings**](HowTo-UI-Layout.md).

![](images/fuxa-alarms2.gif)

It is also possible to configure several actions per alarm like show popup dialog or set a value to a tag.

![](images/fuxa-alarms3.gif)

## Where the state and history are stored

The current alarm state and the alarm history are stored in the **project database** — the same
storage selected in the project storage settings (the SQLite project file by default, or the
PostgreSQL schema) — under the project they belong to. Switching the project storage carries them
with the project, and switching to another project shows that project's own state and history.
On the first start after an update from a version with a local `alarms.fuxap.db` file, that file
is copied once into the project database and is not used any more. See
[**Project storage schema**](storage-schema.md).