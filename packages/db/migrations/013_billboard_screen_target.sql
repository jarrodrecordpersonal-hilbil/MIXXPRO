ALTER TABLE venue_billboards ADD COLUMN target_tv_id TEXT REFERENCES tvs(id);
CREATE INDEX venue_billboards_target_tv ON venue_billboards(target_tv_id) WHERE target_tv_id IS NOT NULL;
INSERT INTO migrations VALUES(13,unixepoch()*1000);
