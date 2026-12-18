# Editing together

Several engineers can open the editor of the same project at the same time, on one server or on several servers that share a PostgreSQL project store.

## Who is editing what

In the editor's views list, a view that someone else is editing shows an orange people icon after its name. Hover it to see who: "Also editing this view: bob". The icon disappears when they open another view or close the editor.

![MainView is being edited by another engineer: the orange people icon after its name](images/editing-together-presence.png)

With several servers on one PostgreSQL project store, you also see the engineers working on the other servers. If a server stops or loses its connection to the store, its engineers disappear from the list within 30 seconds. All the servers need this version: a server of an older version neither shows the engineers of the others nor tells them about its own. The save protection below works between servers either way.

## Your change was not saved

The editor saves each item you change on its own: a view, a device, a script, an alarm, a text, ... It saves it with the version it loaded. If someone else saved the same item after you loaded it, your save is **refused** instead of overwriting their work, and the editor shows:

> 'Main' was changed by another user and your change was not saved. Click to reload the project with the latest version.

Click the message to reload. You get their version and can make your change again. Items that only you changed were saved normally.

Your own quick changes never cause this message: when you change the same item again before its previous save has answered, the editor waits for that answer and sends the next save with the new version.

The check covers every item of a project: views, devices, texts, alarms, recipes, notifications, scripts, reports, map locations, AR markers, and the project-wide entries (layout, charts, graphs, languages, client access, repeaters).

Not checked:

* **Save the whole project** (import, "Save project as", `POST /api/project`) replaces the project as a whole.
* **API calls without a revision**, such as scripts and integrations that call `POST /api/projectData`, work as before.

## For integrators

`GET /api/project/revisions` (administrators, `?projectId=` accepted) returns the revision of every item:

```json
{ "revisions": { "views:v_1a2b": "9b0e11c2a4f07d3e", "devices:d_01": "3f2a9c01b7e4d5aa", "general:layout": "..." } }
```

The key is `<table>:<name>`, where the name is the item's `id` (alarms: `name`, project-wide entries: the command, such as `layout`). Send the revision you based your change on as `rev` in `POST /api/projectData`:

```json
{ "cmd": "set-view", "data": { "id": "v_1a2b", ... }, "rev": "9b0e11c2a4f07d3e" }
```

* `200 { "key", "rev" }`: saved; `rev` is the new revision.
* `409 { "error": "conflict", "key", "rev" }`: someone else changed the item; `rev` is the current revision. Nothing was written.

Use `"rev": ""` to create an item that must not exist yet. Deleting an item that is already deleted is not a conflict.

The revision is a hash of the stored item, so every server of a store computes the same one. On a PostgreSQL store the check and the write of an item hold a lock shared by all the servers, so two servers saving the same item at the same moment can't both be accepted.

The design is in `docs/specs/003-editing-together`.

## Limits

* With several servers, all of them need this version to see each other. A server of an older version neither shows the others' editors nor reports its own.
* The editors of a server that crashes or loses its connection to the store stay visible for up to 30 seconds.
