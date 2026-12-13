-- Up Migration
-- ADR-0035: capture method and a perceptual fingerprint of the analyzed image,
-- so identification outcomes can be compared by capture path and correlated
-- with images without retaining pixels. Both are nullable: legacy, multi-view,
-- and pre-existing images have neither. The table's existing RLS policy
-- (migration 023) already covers the new columns.

-- Repair: node-pg-migrate 9.0.1 ran 024 (which lacked an up marker) as
-- add-then-drop on fresh databases, recording it without crop_provenance.
-- Restore it idempotently; databases migrated earlier already have it.
ALTER TABLE scan.image_assets
  ADD COLUMN IF NOT EXISTS crop_provenance jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'image_assets_crop_provenance_object_check'
      AND conrelid = 'scan.image_assets'::regclass
  ) THEN
    ALTER TABLE scan.image_assets
      ADD CONSTRAINT image_assets_crop_provenance_object_check
      CHECK (crop_provenance IS NULL OR jsonb_typeof(crop_provenance) = 'object');
  END IF;
END
$$;

ALTER TABLE scan.image_assets
  ADD COLUMN capture_method text,
  ADD COLUMN perceptual_hash char(16);

ALTER TABLE scan.image_assets
  ADD CONSTRAINT image_assets_capture_method_check
  CHECK (
    capture_method IS NULL
    OR capture_method IN ('camera_shutter', 'camera_auto', 'file_upload')
  );

ALTER TABLE scan.image_assets
  ADD CONSTRAINT image_assets_perceptual_hash_check
  CHECK (perceptual_hash IS NULL OR perceptual_hash ~ '^[0-9a-f]{16}$');

-- Down Migration

ALTER TABLE scan.image_assets
  DROP CONSTRAINT image_assets_perceptual_hash_check;

ALTER TABLE scan.image_assets
  DROP CONSTRAINT image_assets_capture_method_check;

ALTER TABLE scan.image_assets
  DROP COLUMN perceptual_hash,
  DROP COLUMN capture_method;
