# Data model 003: Editing together

No stored data changes. Messages:

```json
POST /api/projectData        { "cmd": "set-view", "data": { "id": "v1", ... }, "rev": "3f2a9c01b7e4d5aa" }
200                          { "key": "views:v1", "rev": "9b0e11c2a4f07d3e" }
409                          { "error": "conflict", "message": "views:v1 was changed by someone else", "key": "views:v1", "rev": "9b0e11c2a4f07d3e" }
GET /api/project/revisions   { "revisions": { "views:v1": "9b0e11c2a4f07d3e", "general:layout": "..." } }
socket editor-presence       { "viewId": "v1" }                      (client -> server)
socket editor-presence       { "editors": [{ "id": "socket id", "user": "bob", "viewId": "v1" }] }   (server -> room)
NOTIFY fuxa_presence         { "origin": "instance uuid", "schema": "", "type": "editors", "project": 3, "editors": [{ "id": "socket id", "user": "bob", "viewId": "v1" }] }
NOTIFY fuxa_presence         { "origin": "instance uuid", "schema": "", "type": "request" }      ("bye" the same)
```
