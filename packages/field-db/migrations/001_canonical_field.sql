-- MIXXPRO field records. This migration is PostgreSQL-only and runs inside the
-- transaction owned by migrate.mjs. It never opens or modifies the SQLite pilot.

CREATE TABLE mixx_field.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_type text NOT NULL CHECK (location_type IN ('venue', 'retail_store')),
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 160),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mixx_field.bottles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE CHECK (sku ~ '^[A-Z0-9][A-Z0-9._-]{0,63}$'),
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 200),
  -- USD for this field release. node-postgres returns NUMERIC as a decimal string.
  -- Zero is permitted, but must not become a price-ratio denominator in Goggles.
  msrp numeric(10,2) NOT NULL CHECK (msrp >= 0 AND msrp < 'Infinity'::numeric),
  is_third_party boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Minimal registry needed to enforce the optional tag screen relationship.
-- Existing MIXXWAVE TV UUIDs can be preserved during explicit field provisioning.
-- Pairing credentials, manifests and heartbeats are part of Ticket #5.
CREATE TABLE mixx_field.screens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES mixx_field.locations(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, location_id)
);
CREATE INDEX screens_location_idx ON mixx_field.screens(location_id);

CREATE TABLE mixx_field.ratepour_tags (
  tag_slug text PRIMARY KEY CHECK (
    char_length(tag_slug) BETWEEN 3 AND 96 AND tag_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  ),
  location_id uuid NOT NULL REFERENCES mixx_field.locations(id) ON DELETE RESTRICT,
  bottle_id uuid NOT NULL REFERENCES mixx_field.bottles(id) ON DELETE RESTRICT,
  screen_id uuid,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (screen_id, location_id)
    REFERENCES mixx_field.screens(id, location_id) ON DELETE RESTRICT
);
CREATE INDEX ratepour_tags_location_idx ON mixx_field.ratepour_tags(location_id);
CREATE INDEX ratepour_tags_bottle_idx ON mixx_field.ratepour_tags(bottle_id);
CREATE INDEX ratepour_tags_screen_idx ON mixx_field.ratepour_tags(screen_id, location_id)
  WHERE screen_id IS NOT NULL;

CREATE TABLE mixx_field.scan_events (
  -- Reuse this ID for an internal transport retry; a repeat INSERT cannot count twice.
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tag_slug text NOT NULL REFERENCES mixx_field.ratepour_tags(tag_slug) ON DELETE RESTRICT,
  location_id uuid NOT NULL REFERENCES mixx_field.locations(id) ON DELETE RESTRICT,
  bottle_id uuid NOT NULL REFERENCES mixx_field.bottles(id) ON DELETE RESTRICT,
  screen_id uuid,
  scanned_at timestamptz NOT NULL,
  FOREIGN KEY (screen_id, location_id)
    REFERENCES mixx_field.screens(id, location_id) ON DELETE RESTRICT
);
CREATE INDEX scan_events_location_time_idx ON mixx_field.scan_events(location_id, scanned_at DESC);
CREATE INDEX scan_events_bottle_time_idx ON mixx_field.scan_events(bottle_id, scanned_at DESC);
CREATE INDEX scan_events_tag_time_idx ON mixx_field.scan_events(tag_slug, scanned_at DESC);
CREATE INDEX scan_events_screen_time_idx ON mixx_field.scan_events(screen_id, scanned_at DESC)
  WHERE screen_id IS NOT NULL;

CREATE FUNCTION mixx_field.attribute_scan() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  resolved_tag record;
BEGIN
  -- An explicit shared row lock serializes a scan with tag edits or deactivation.
  -- Attribution and time are server-owned even if a caller supplies these fields.
  SELECT location_id, bottle_id, screen_id INTO resolved_tag
    FROM mixx_field.ratepour_tags
    WHERE tag_slug = NEW.tag_slug AND is_active
      AND location_id = nullif(current_setting('mixx.location_id', true), '')::uuid
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'RatePour tag is unavailable' USING ERRCODE = '23503';
  END IF;
  NEW.location_id := resolved_tag.location_id;
  NEW.bottle_id := resolved_tag.bottle_id;
  NEW.screen_id := resolved_tag.screen_id;
  NEW.scanned_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER scan_events_attribute BEFORE INSERT ON mixx_field.scan_events
  FOR EACH ROW EXECUTE FUNCTION mixx_field.attribute_scan();

CREATE FUNCTION mixx_field.reject_scan_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Scan events are append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER scan_events_immutable BEFORE UPDATE OR DELETE ON mixx_field.scan_events
  FOR EACH ROW EXECUTE FUNCTION mixx_field.reject_scan_mutation();

-- The catalogue is shared; location-owned field records are isolated. A backend
-- must first authorize its guest/device/operator, then set transaction-local
-- mixx.location_id. This setting is not an identity or a browser-supplied grant.
ALTER TABLE mixx_field.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE mixx_field.locations FORCE ROW LEVEL SECURITY;
CREATE POLICY locations_scope ON mixx_field.locations
  USING (id = nullif(current_setting('mixx.location_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('mixx.location_id', true), '')::uuid);

ALTER TABLE mixx_field.screens ENABLE ROW LEVEL SECURITY;
ALTER TABLE mixx_field.screens FORCE ROW LEVEL SECURITY;
CREATE POLICY screens_scope ON mixx_field.screens
  USING (location_id = nullif(current_setting('mixx.location_id', true), '')::uuid)
  WITH CHECK (location_id = nullif(current_setting('mixx.location_id', true), '')::uuid);

ALTER TABLE mixx_field.ratepour_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE mixx_field.ratepour_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY ratepour_tags_scope ON mixx_field.ratepour_tags
  USING (location_id = nullif(current_setting('mixx.location_id', true), '')::uuid)
  WITH CHECK (location_id = nullif(current_setting('mixx.location_id', true), '')::uuid);

ALTER TABLE mixx_field.scan_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE mixx_field.scan_events FORCE ROW LEVEL SECURITY;
CREATE POLICY scan_events_scope ON mixx_field.scan_events
  USING (location_id = nullif(current_setting('mixx.location_id', true), '')::uuid)
  WITH CHECK (location_id = nullif(current_setting('mixx.location_id', true), '')::uuid);

-- No public function access or table grants. Deployment uses a separate
-- non-owner, non-superuser, NOBYPASSRLS runtime role with explicit privileges.
REVOKE ALL ON FUNCTION mixx_field.attribute_scan() FROM PUBLIC;
REVOKE ALL ON FUNCTION mixx_field.reject_scan_mutation() FROM PUBLIC;
