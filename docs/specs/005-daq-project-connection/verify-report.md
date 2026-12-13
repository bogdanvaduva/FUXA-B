# Verify report 005: DAQ storage on the project's connection

Date: 2026-12-13. Gate: **green**.

| AC | Evidence | Result |
|---|---|---|
| AC-1 | `client/test/daq-project-connection.test.cjs` "the option can be turned on only with a PostgreSQL project storage" (toggle disabled unless the project storage in use is `postgres`, hint shown) | pass |
| AC-2 | client test "with the option on only the table name is shown"; `server/test/api/daqProjectConnectionApi.test.js` "saves only the table name with the project connection" | pass |
| AC-3 | `server/test/storage/daqProjectConnection.test.js` "records in the project schema with the project login", "uses the project storage connection when the option is on", "starts without DAQ credentials" | pass |
| AC-4 | daqProjectConnection "a backend created after a project storage switch records in the new schema"; the switch restarts the runtime, which resets the DAQ nodes (log `daqstorage reset!` after the switch) | pass |
| AC-5 | daqProjectConnection "falls back to SQLite when the project storage is not PostgreSQL"; API test "tells the admin whether the project connection is used" (`fallback-sqlite`); client warning `dlg.app-settings-daqstore-project-connection-fallback` | pass |
| AC-6 | API test "refuses a project table as the DAQ table" (400 `invalid_table`); backend test "writes nothing to a project table" (device table `views`: no insert, no table, read refused) | pass |
| AC-7 | daqProjectConnection "keeps the own connection when the option is off" (resolver and backend); API test "keeps the own connection when the option is off"; existing `postgresqlDeviceTable.test.js` unchanged and passing | pass |
| AC-8 | Server: 1571 passing, 68 pending, 0 failing. Client: 148 pass, 16 fail (the 16 known failures that predate phase 2: 12 Playwright, 4 widget-shared-tag-bindings). eslint clean on the changed client files | pass |

Not covered by automated tests: a live PostgreSQL run (the PostgreSQL tests need `FUXA_TEST_PG`; the backend tests use a fake pool).
