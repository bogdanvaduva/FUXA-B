-- FUXA project storage, PostgreSQL schema (idempotent, run on every init)
-- Single-store model: ALL projects live in one schema. Each project is a row in the
-- `projects` table; every scoped table has a `project_id` column referencing projects(id).
-- value: JSON (not JSONB) keeps the stored text byte for byte (key order) and validates it
-- seq:   renewed on every write, reads are ORDER BY seq like the SQLite rowid order after INSERT OR REPLACE
-- The tables are created in the first schema of the search_path (settings.storage.postgres.schema, default public)

CREATE SEQUENCE IF NOT EXISTS prjstorage_seq;

CREATE TABLE IF NOT EXISTS projects (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    title TEXT,
    permission JSON
);

CREATE TABLE IF NOT EXISTS general (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS views (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS devices (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, connection TEXT, cntid TEXT, cntpwd TEXT, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS devicesSecurity (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS texts (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS alarms (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS recipes (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS notifications (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS scripts (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS reports (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS locations (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));
CREATE TABLE IF NOT EXISTS arMarkers (name TEXT, project_id INTEGER NOT NULL REFERENCES projects(id), value JSON, seq BIGINT NOT NULL DEFAULT nextval('prjstorage_seq'), PRIMARY KEY (name, project_id));

-- alarm state/history (spec 007): operational rows, not key/value sections
CREATE TABLE IF NOT EXISTS alarmstate (nametype TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id), type TEXT, status TEXT, ontime BIGINT, offtime BIGINT, acktime BIGINT, PRIMARY KEY (nametype, project_id));
CREATE TABLE IF NOT EXISTS alarmchronicle (sn BIGSERIAL PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), nametype TEXT, type TEXT, status TEXT, text TEXT, grp TEXT, ontime BIGINT, offtime BIGINT, acktime BIGINT, userack TEXT, value TEXT);
CREATE TABLE IF NOT EXISTS alarmmeta (name TEXT PRIMARY KEY, value TEXT);

-- scheduler state (spec 021, ADR-009): one row per scheduler and project
CREATE TABLE IF NOT EXISTS schedulerstate (id TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id), data TEXT, last_run TEXT, created_at TEXT, updated_at TEXT, PRIMARY KEY (project_id, id));

-- plugin list of the store (spec 018): store-wide, not per project
CREATE TABLE IF NOT EXISTS plugins (name TEXT PRIMARY KEY, version TEXT NOT NULL, value TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS storemeta (name TEXT PRIMARY KEY, value TEXT);

-- index on project_id for lookups (primary key already covers (name, project_id))
CREATE INDEX IF NOT EXISTS idx_general_project_id ON general(project_id);
CREATE INDEX IF NOT EXISTS idx_views_project_id ON views(project_id);
CREATE INDEX IF NOT EXISTS idx_devices_project_id ON devices(project_id);
CREATE INDEX IF NOT EXISTS idx_devicessecurity_project_id ON devicessecurity(project_id);
CREATE INDEX IF NOT EXISTS idx_texts_project_id ON texts(project_id);
CREATE INDEX IF NOT EXISTS idx_alarms_project_id ON alarms(project_id);
CREATE INDEX IF NOT EXISTS idx_recipes_project_id ON recipes(project_id);
CREATE INDEX IF NOT EXISTS idx_notifications_project_id ON notifications(project_id);
CREATE INDEX IF NOT EXISTS idx_scripts_project_id ON scripts(project_id);
CREATE INDEX IF NOT EXISTS idx_reports_project_id ON reports(project_id);
CREATE INDEX IF NOT EXISTS idx_locations_project_id ON locations(project_id);
CREATE INDEX IF NOT EXISTS idx_armarkers_project_id ON armarkers(project_id);
CREATE INDEX IF NOT EXISTS idx_alarmstate_project_id ON alarmstate(project_id);
CREATE INDEX IF NOT EXISTS idx_alarmchronicle_project_ontime ON alarmchronicle(project_id, ontime);
CREATE INDEX IF NOT EXISTS idx_alarmchronicle_project_nametype_ontime ON alarmchronicle(project_id, nametype, ontime);
