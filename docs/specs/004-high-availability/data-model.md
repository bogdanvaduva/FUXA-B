# Data model 004: High availability

```sql
CREATE TABLE IF NOT EXISTS <schema>.fuxa_ha_lease (
    project_id integer PRIMARY KEY,
    owner      text        NOT NULL,
    expires_at timestamptz NOT NULL
);
```

```js
ha: { enabled: false, node: '', leaseSeconds: 15 }           // settings
gateway: { server: ['https://a.example.com', 'https://b.example.com'] }   // or 'https://a,https://b'
```

```json
GET /api/ha/health   200 { "role": "active" }   |  503 { "role": "standby" }
GET /api/ha/status   { "enabled": true, "node": "srv-a:4211", "role": "active", "projectId": 1,
                       "owner": "srv-a:4211", "expiresAt": "2026-12-12T21:00:15.000Z" }
```

Gateway close code `4503` reason `standby`.
