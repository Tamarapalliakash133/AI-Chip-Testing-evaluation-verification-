-- Additive: legacy single-user measurements have no tenant and are not automatically exposed.
CREATE TABLE IF NOT EXISTS resources (
 id VARCHAR PRIMARY KEY, org VARCHAR NOT NULL, project VARCHAR, kind VARCHAR,
 key VARCHAR UNIQUE, state VARCHAR, stamp DOUBLE PRECISION, body JSON NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_resources_org ON resources(org);
CREATE INDEX IF NOT EXISTS ix_resources_kind ON resources(kind);
CREATE INDEX IF NOT EXISTS ix_resources_project ON resources(project);
