CREATE TABLE billboard_map_fallbacks(
 code TEXT PRIMARY KEY,
 venue_id TEXT NOT NULL REFERENCES venues(id),
 created_at INTEGER NOT NULL
);
INSERT INTO migrations VALUES(14,unixepoch()*1000);
