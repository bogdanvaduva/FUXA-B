-- ============================================================================
-- FUXA project storage: upgrade PostgreSQL from the OLD schema to the SINGLE-STORE schema
-- ============================================================================
-- Pure SQL, executed by FUXA on startup when an old-format database is detected.
-- It is also runnable with psql; the caller must set the search_path to the project
-- schema and wrap the whole file in one transaction, e.g.:
--
--   PGOPTIONS="-c search_path=<project-schema>" psql -1 "<connection>" -f migrate-to-single-store.sql
--
-- Run on an EXISTING FUXA project from BEFORE the single-store change. One-way
-- migration: take a backup/schema dump first.
--
-- What it does:
--   1. creates the `projects` table (with the `default` project, id = 1)
--   2. adds a `project_id` column to every scoped table
--   3. drops the old single-column primary key (name) and adds (name, project_id)
--   4. assigns all existing rows to the default project (project_id = 1)
--   5. adds the foreign keys and project_id indexes
--
-- The `seq` column and the stored JSON text are preserved unchanged, so the read
-- order and the exact values stay the same.
-- ============================================================================

-- 1. projects table (the new project registry)
CREATE TABLE IF NOT EXISTS projects (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    title TEXT
);
ALTER TABLE projects ADD COLUMN IF NOT EXISTS permission JSON;
-- Full access for the imported project (all groups), not an implicit null permission.
INSERT INTO projects (name, title, permission) VALUES ('default', 'default', '{"groups":255,"roles":[]}')
    ON CONFLICT (name) DO NOTHING;

-- 2. add the project_id column to every scoped table (temporarily default 0)
ALTER TABLE general ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE views ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devicesSecurity ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE texts ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE alarms ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE scripts ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE locations ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;
ALTER TABLE arMarkers ADD COLUMN IF NOT EXISTS project_id INTEGER NOT NULL DEFAULT 0;

-- 3. replace the old (name) primary key with (name, project_id)
ALTER TABLE general DROP CONSTRAINT IF EXISTS general_pkey CASCADE;
ALTER TABLE views DROP CONSTRAINT IF EXISTS views_pkey CASCADE;
ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_pkey CASCADE;
ALTER TABLE devicesSecurity DROP CONSTRAINT IF EXISTS devicessecurity_pkey CASCADE;
ALTER TABLE texts DROP CONSTRAINT IF EXISTS texts_pkey CASCADE;
ALTER TABLE alarms DROP CONSTRAINT IF EXISTS alarms_pkey CASCADE;
ALTER TABLE recipes DROP CONSTRAINT IF EXISTS recipes_pkey CASCADE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_pkey CASCADE;
ALTER TABLE scripts DROP CONSTRAINT IF EXISTS scripts_pkey CASCADE;
ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_pkey CASCADE;
ALTER TABLE locations DROP CONSTRAINT IF EXISTS locations_pkey CASCADE;
ALTER TABLE arMarkers DROP CONSTRAINT IF EXISTS armarkers_pkey CASCADE;

ALTER TABLE general ADD PRIMARY KEY (name, project_id);
ALTER TABLE views ADD PRIMARY KEY (name, project_id);
ALTER TABLE devices ADD PRIMARY KEY (name, project_id);
ALTER TABLE devicesSecurity ADD PRIMARY KEY (name, project_id);
ALTER TABLE texts ADD PRIMARY KEY (name, project_id);
ALTER TABLE alarms ADD PRIMARY KEY (name, project_id);
ALTER TABLE recipes ADD PRIMARY KEY (name, project_id);
ALTER TABLE notifications ADD PRIMARY KEY (name, project_id);
ALTER TABLE scripts ADD PRIMARY KEY (name, project_id);
ALTER TABLE reports ADD PRIMARY KEY (name, project_id);
ALTER TABLE locations ADD PRIMARY KEY (name, project_id);
ALTER TABLE arMarkers ADD PRIMARY KEY (name, project_id);

-- 4. assign all existing rows to the default project (resolve the real id, do not assume 1)
UPDATE general SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE views SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE devices SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE devicesSecurity SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE texts SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE alarms SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE recipes SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE notifications SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE scripts SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE reports SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE locations SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;
UPDATE arMarkers SET project_id = (SELECT id FROM projects WHERE name = 'default') WHERE project_id = 0;

-- 5. foreign keys and indexes
ALTER TABLE general ADD CONSTRAINT fk_general_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE views ADD CONSTRAINT fk_views_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE devices ADD CONSTRAINT fk_devices_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE devicesSecurity ADD CONSTRAINT fk_devicessecurity_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE texts ADD CONSTRAINT fk_texts_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE alarms ADD CONSTRAINT fk_alarms_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE recipes ADD CONSTRAINT fk_recipes_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE notifications ADD CONSTRAINT fk_notifications_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE scripts ADD CONSTRAINT fk_scripts_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE reports ADD CONSTRAINT fk_reports_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE locations ADD CONSTRAINT fk_locations_project FOREIGN KEY (project_id) REFERENCES projects(id);
ALTER TABLE arMarkers ADD CONSTRAINT fk_armarkers_project FOREIGN KEY (project_id) REFERENCES projects(id);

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
