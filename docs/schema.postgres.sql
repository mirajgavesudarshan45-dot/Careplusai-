-- CivicPulse AI — PostgreSQL / Supabase Production Reference Schema
-- Matches the 12-table live SQLite schema in server/db.ts.
-- Compatible with PostgreSQL 14+ and Supabase (run in SQL Editor or via psql).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY DEFAULT ('dept-' || substr(gen_random_uuid()::text, 1, 8)),
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  default_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  contact_email TEXT,
  sla_ack_hours INTEGER NOT NULL DEFAULT 24 CHECK (sla_ack_hours BETWEEN 1 AND 720),
  sla_resolve_hours INTEGER NOT NULL DEFAULT 72 CHECK (sla_resolve_hours BETWEEN 1 AND 2160),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('citizen', 'field_officer', 'admin')),
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  zone TEXT,
  preferred_language TEXT NOT NULL DEFAULT 'en',
  default_share_exact_publicly BOOLEAN NOT NULL DEFAULT FALSE,
  email_notifications BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  approx_latitude DOUBLE PRECISION NOT NULL,
  approx_longitude DOUBLE PRECISION NOT NULL,
  address TEXT NOT NULL,
  landmark TEXT,
  ward_zone TEXT NOT NULL,
  location_context TEXT NOT NULL DEFAULT 'residential' CHECK (
    location_context IN ('low_traffic', 'residential', 'commercial', 'main_arterial', 'school_hospital_zone')
  ),
  share_exact_publicly BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS complaints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ref_code TEXT NOT NULL UNIQUE,
  reporter_id UUID REFERENCES users(id) ON DELETE SET NULL,
  demo_reporter_label TEXT,
  location_id UUID NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  assigned_officer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  original_language TEXT NOT NULL DEFAULT 'en',
  original_description TEXT,
  category TEXT NOT NULL CHECK (category IN (
    'pothole_road', 'garbage', 'water_leakage', 'streetlight',
    'open_manhole', 'blocked_drainage', 'damaged_infrastructure'
  )),
  ai_predicted_category TEXT,
  ai_confidence DOUBLE PRECISION CHECK (ai_confidence IS NULL OR (ai_confidence >= 0 AND ai_confidence <= 1)),
  ai_summary TEXT,
  ai_visual_evidence TEXT,
  ai_missing_info JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_manually_corrected BOOLEAN NOT NULL DEFAULT FALSE,
  ai_model_used TEXT,
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  ai_suggested_severity TEXT,
  public_safety_risk TEXT NOT NULL DEFAULT 'medium' CHECK (public_safety_risk IN ('low', 'medium', 'high')),
  priority_score INTEGER NOT NULL DEFAULT 50 CHECK (priority_score BETWEEN 0 AND 100),
  priority_band TEXT NOT NULL DEFAULT 'medium' CHECK (priority_band IN ('low', 'medium', 'high', 'urgent')),
  priority_breakdown JSONB NOT NULL,
  priority_verified_by_admin BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN (
    'submitted', 'under_review', 'assigned', 'in_progress',
    'pending_verification', 'resolved', 'verified_closed',
    'rejected', 'duplicate_merged'
  )),
  merged_into_id UUID REFERENCES complaints(id) ON DELETE SET NULL,
  recurrence_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  embedding JSONB,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  acknowledged_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  verified_closed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS complaint_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  role_type TEXT NOT NULL DEFAULT 'initial' CHECK (role_type IN ('initial', 'progress', 'before', 'after', 'resolution')),
  storage_filename TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  caption TEXT,
  is_sample_asset BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  officer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_by UUID REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  changed_by_name TEXT NOT NULL,
  changed_by_role TEXT NOT NULL,
  note TEXT,
  is_internal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS duplicate_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  primary_complaint_id UUID NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  duplicate_complaint_id UUID NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  similarity_score DOUBLE PRECISION NOT NULL CHECK (similarity_score BETWEEN 0 AND 1),
  distance_meters INTEGER NOT NULL CHECK (distance_meters >= 0),
  detection_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'flagged' CHECK (status IN ('flagged', 'confirmed_merged', 'dismissed')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  UNIQUE (primary_complaint_id, duplicate_complaint_id),
  CHECK (primary_complaint_id <> duplicate_complaint_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  complaint_id UUID REFERENCES complaints(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info' CHECK (type IN ('info', 'assignment', 'status', 'resolution', 'duplicate', 'feedback')),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID NOT NULL UNIQUE REFERENCES complaints(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  outcome_verified BOOLEAN NOT NULL DEFAULT TRUE,
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_locations_ward ON locations(ward_zone);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);
CREATE INDEX IF NOT EXISTS idx_complaints_category ON complaints(category);
CREATE INDEX IF NOT EXISTS idx_complaints_priority ON complaints(priority_score DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_reporter ON complaints(reporter_id);
CREATE INDEX IF NOT EXISTS idx_complaints_officer ON complaints(assigned_officer_id);
CREATE INDEX IF NOT EXISTS idx_complaints_department ON complaints(department_id);
CREATE INDEX IF NOT EXISTS idx_complaints_demo ON complaints(is_demo);
CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_images_complaint ON complaint_images(complaint_id);
CREATE INDEX IF NOT EXISTS idx_history_complaint ON status_history(complaint_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_assignments_complaint ON assignments(complaint_id, is_active);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
