# Working in the editor

The editor, at `http://<server>:1881/editor`, is where an administrator builds the project. This page explains how it
is organised, how projects are saved and copied, and the handling that saves time.

## The Setup rail

The rail on the left of the editor groups everything you configure, in the order you usually need it:

| Group | What is in it |
|---|---|
| **Design** | Views, Layout (menu and header of the runtime), Line charts, Bar & Pie charts, Map locations, AR markers, Repeater data |
| **Connect** | Connections (devices and tags), API Keys |
| **Automate** | Alarms, Notifications, Scripts, Node-RED, Reports, Recipes |
| **Access** | Users, Roles, the system functions allowed in client views |
| **System** | Settings, Language, Plugins, Logs |

The search field at the top finds a setting, a connection or a page by name.

![The Setup rail with the Automate group open](images/editor-setup-rail.png)

## Projects

A server has one **open** project: the editor works on it and it runs. Other projects of the same store can run at the
same time ([Several projects running](HowTo-Project-Runtimes.md)).

**Saving.** Every change is saved to the server as soon as you confirm a dialog (a connection, a tag, a chart, ...).
A view is saved when you select another one or leave the editor. **Save Project** forces the save. Changes are live in
the runtime at once: there is no separate deploy step. To prepare a large change without disturbing the operators,
export the project, work on a copy on a test server, and import it when it is ready.

**Creating.** A new project replaces the open project with an empty one (with only an empty main view).

![](images/fuxa-project.png)

**Exporting and importing.** **Save Project As…** exports the whole project to a JSON file (`MyProject.json`): use
it as a backup before big changes, or to move a project to another server. **Open Project** loads an exported file.
The export holds the project only: users, history and alarm history stay on the server (see
[Backups and updates](Setup-Scenarios.md#backups-and-updates)).

**Several engineers.** Several administrators can work on the same project at once; a save based on an old version of
an item is refused instead of overwriting someone else's work. See [Editing together](HowTo-Editing-Together.md).

## Moving dialogs

Every dialog, in the editor and in the running views, can be moved out of the way of what it covers:

- hold its **title** (or, for a dialog without one, its top bar: the bar of the close button, the header, or the thin
  bar at the top of the date range picker and of the user information popup) and drag, with the mouse, a finger or a
  pen; the free edge of the dialog's frame, where there is one, works too;
- the content never moves a dialog: fields, lists, drawings, a view opened as a dialog and video keep their own use,
  and the close icon and buttons in a title just do their job;
- a dialog can't be lost: at least 48 px of it stays on screen, also when the window gets smaller;
- a dialog opens at its usual place every time; positions are not remembered.

## Keyboard shortcuts

In the view editor:

| Keys | Action |
|---|---|
| Ctrl + Z / Ctrl + Y | Undo / redo |
| Ctrl + C / Ctrl + V | Copy / paste the selected item |
| Ctrl + X | Cut the selected item |
| Ctrl + D | Duplicate the selected item |
| Ctrl + A | Select all items |
| Ctrl + G | Group or ungroup the selected items |
| Tab / Shift + Tab, Shift + O / Shift + P | Select the previous / next item |
| Shift + arrow keys | Move the selected item |
| Ctrl + Left / Right | Rotate the selected item |
| Ctrl + Shift + Left / Right | Rotate the selected item in big steps |
| Ctrl + Up / Down | Zoom in / out on the centre |
| Shift + mouse wheel | Zoom at the mouse position |
| Shift while resizing with the mouse | Keep the width and height in proportion |
| Shift while drawing a line | Horizontal, vertical or 45° lines only |
