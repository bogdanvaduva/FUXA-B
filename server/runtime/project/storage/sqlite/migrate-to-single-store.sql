-- ============================================================================
-- FUXA project storage: upgrade SQLite from the OLD schema to the SINGLE-STORE schema
-- ============================================================================
-- Run this on an EXISTING project.fuxap.db created by a FUXA version BEFORE the
-- single-store multi-project change. It is a one-way migration: back up the file first.
--
-- Usage (from the server folder):
--   sqlite3 _appdata/project.fuxap.db < runtime/project/storage/sqlite/migrate-to-single-store.sql
--
-- What it does:
--   1. creates the `projects` table (with the `default` project, id = 1, with
--      explicit full access: groups = 255, roles = [])
--   2. recreates every scoped table with a `project_id` column and a composite
--      primary key (name, project_id)
--   3. copies all existing rows into the default project (project_id = 1),
--      preserving the original read order (rowid order)
--   4. adds the project_id indexes
--
-- After this, FUXA's normal startup is a no-op on the schema (the backend only
-- checks that the tables exist), so you can start the new version directly.
-- ============================================================================

PRAGMA foreign_keys = OFF;
BEGIN TRANSACTION;

-- 1. projects table (the new project registry)
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    title TEXT,
    permission TEXT
);
-- Full access for the imported project (all groups), not an implicit null permission.
INSERT OR IGNORE INTO projects (id, name, title, permission) VALUES (1, 'default', 'default', '{"groups":255,"roles":[]}');

-- 2. general
ALTER TABLE general RENAME TO general_old;
CREATE TABLE general (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO general (name, project_id, value) SELECT name, 1, value FROM general_old ORDER BY rowid;
DROP TABLE general_old;

-- 3. views
ALTER TABLE views RENAME TO views_old;
CREATE TABLE views (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO views (name, project_id, value) SELECT name, 1, value FROM views_old ORDER BY rowid;
DROP TABLE views_old;

-- 4. devices (keeps the legacy connection / cntid / cntpwd columns)
ALTER TABLE devices RENAME TO devices_old;
CREATE TABLE devices (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    connection TEXT,
    cntid TEXT,
    cntpwd TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO devices (name, project_id, value, connection, cntid, cntpwd)
    SELECT name, 1, value, connection, cntid, cntpwd FROM devices_old ORDER BY rowid;
DROP TABLE devices_old;

-- 5. devicesSecurity
ALTER TABLE devicesSecurity RENAME TO devicesSecurity_old;
CREATE TABLE devicesSecurity (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO devicesSecurity (name, project_id, value) SELECT name, 1, value FROM devicesSecurity_old ORDER BY rowid;
DROP TABLE devicesSecurity_old;

-- 6. texts
ALTER TABLE texts RENAME TO texts_old;
CREATE TABLE texts (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO texts (name, project_id, value) SELECT name, 1, value FROM texts_old ORDER BY rowid;
DROP TABLE texts_old;

-- 7. alarms
ALTER TABLE alarms RENAME TO alarms_old;
CREATE TABLE alarms (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO alarms (name, project_id, value) SELECT name, 1, value FROM alarms_old ORDER BY rowid;
DROP TABLE alarms_old;

-- 8. recipes
ALTER TABLE recipes RENAME TO recipes_old;
CREATE TABLE recipes (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO recipes (name, project_id, value) SELECT name, 1, value FROM recipes_old ORDER BY rowid;
DROP TABLE recipes_old;

-- 9. notifications
ALTER TABLE notifications RENAME TO notifications_old;
CREATE TABLE notifications (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO notifications (name, project_id, value) SELECT name, 1, value FROM notifications_old ORDER BY rowid;
DROP TABLE notifications_old;

-- 10. scripts
ALTER TABLE scripts RENAME TO scripts_old;
CREATE TABLE scripts (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO scripts (name, project_id, value) SELECT name, 1, value FROM scripts_old ORDER BY rowid;
DROP TABLE scripts_old;

-- 11. reports
ALTER TABLE reports RENAME TO reports_old;
CREATE TABLE reports (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO reports (name, project_id, value) SELECT name, 1, value FROM reports_old ORDER BY rowid;
DROP TABLE reports_old;

-- 12. locations
ALTER TABLE locations RENAME TO locations_old;
CREATE TABLE locations (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO locations (name, project_id, value) SELECT name, 1, value FROM locations_old ORDER BY rowid;
DROP TABLE locations_old;

-- 13. arMarkers
ALTER TABLE arMarkers RENAME TO arMarkers_old;
CREATE TABLE arMarkers (
    name TEXT NOT NULL,
    project_id INTEGER NOT NULL DEFAULT 1,
    value TEXT,
    PRIMARY KEY (name, project_id),
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
INSERT INTO arMarkers (name, project_id, value) SELECT name, 1, value FROM arMarkers_old ORDER BY rowid;
DROP TABLE arMarkers_old;

-- 4. indexes on project_id
CREATE INDEX IF NOT EXISTS idx_general_project_id ON general(project_id);
CREATE INDEX IF NOT EXISTS idx_views_project_id ON views(project_id);
CREATE INDEX IF NOT EXISTS idx_devices_project_id ON devices(project_id);
CREATE INDEX IF NOT EXISTS idx_devicessecurity_project_id ON devicesSecurity(project_id);
CREATE INDEX IF NOT EXISTS idx_texts_project_id ON texts(project_id);
CREATE INDEX IF NOT EXISTS idx_alarms_project_id ON alarms(project_id);
CREATE INDEX IF NOT EXISTS idx_recipes_project_id ON recipes(project_id);
CREATE INDEX IF NOT EXISTS idx_notifications_project_id ON notifications(project_id);
CREATE INDEX IF NOT EXISTS idx_scripts_project_id ON scripts(project_id);
CREATE INDEX IF NOT EXISTS idx_reports_project_id ON reports(project_id);
CREATE INDEX IF NOT EXISTS idx_locations_project_id ON locations(project_id);
CREATE INDEX IF NOT EXISTS idx_armarkers_project_id ON arMarkers(project_id);

COMMIT;
PRAGMA foreign_keys = ON;

-- Optional verification (should list the default project and the copied rows):
--   SELECT id, name, title, permission FROM projects;
--   SELECT 'general', count(*) FROM general UNION ALL SELECT 'views', count(*) FROM views;
