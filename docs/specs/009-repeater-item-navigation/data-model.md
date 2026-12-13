# Data model 009 — menu table and project rows (one-off build)

No core schema changes. The menu data lives in an integrator-owned table in the project
PostgreSQL database, read through the existing reader-login Repeater node (`@project-pg`).

```sql
CREATE TABLE IF NOT EXISTS fuxa.fuxa_menu (
    label text    NOT NULL,   -- shown by the template button (@label)
    view  text    NOT NULL,   -- target view name or id (@view)
    ord   integer NOT NULL DEFAULT 0
);
GRANT SELECT ON fuxa.fuxa_menu TO <storage.postgres.reader.user>;
```

Rows (one per existing view of project `default`, ordered):

| label | view |
|---|---|
| Harta | Map |
| Presiuni | MainView |
| Bazine | Bazine |
| SensorPress | SensorPress |
| Tags | Tags |
| Pressure | Pressure |
| Sulzer EC531 | Sulzer_EC531_Station |
| Message | Message |
| Copalnic–Manastur | SP_2_Copalnic_Manastur |

View references are by **name** (`getView` matches id or name); renaming a view in the editor
renames the match target, ids would survive a rename — by-name rows are what a human maintains
in the table.

Project rows touched (project_id of `default`): `views` (+2 rows: `MenuEntry`, `MainMenu`),
`general` (`repeaters` append, `layout` navigation append). No other tables.
