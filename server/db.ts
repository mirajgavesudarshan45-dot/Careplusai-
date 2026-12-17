import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { calculatePriority } from '../src/shared/priorityEngine.ts';
import { roundCoordinateForPrivacy } from '../src/shared/similarity.ts';
import type {
  ComplaintStatus,
  IssueCategory,
  LocationContext,
  SafetyRisk,
  Severity,
} from '../src/shared/types.ts';
import { DEFAULT_DB_PATH, SAMPLE_ASSETS } from './config.ts';

export type AppDb = DatabaseSync;

const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  default_categories_json TEXT NOT NULL DEFAULT '[]',
  contact_email TEXT,
  sla_ack_hours INTEGER NOT NULL DEFAULT 24,
  sla_resolve_hours INTEGER NOT NULL DEFAULT 72,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('citizen', 'field_officer', 'admin')),
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  zone TEXT,
  preferred_language TEXT NOT NULL DEFAULT 'en',
  default_share_exact_publicly INTEGER NOT NULL DEFAULT 0,
  email_notifications INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id TEXT PRIMARY KEY,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  approx_latitude REAL NOT NULL,
  approx_longitude REAL NOT NULL,
  address TEXT NOT NULL,
  landmark TEXT,
  ward_zone TEXT NOT NULL,
  location_context TEXT NOT NULL DEFAULT 'residential',
  share_exact_publicly INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS complaints (
  id TEXT PRIMARY KEY,
  ref_code TEXT NOT NULL UNIQUE,
  reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  demo_reporter_label TEXT,
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  assigned_officer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  original_language TEXT NOT NULL DEFAULT 'en',
  original_description TEXT,
  category TEXT NOT NULL CHECK (category IN (
    'pothole_road', 'garbage', 'water_leakage', 'streetlight',
    'open_manhole', 'blocked_drainage', 'damaged_infrastructure'
  )),
  ai_predicted_category TEXT,
  ai_confidence REAL,
  ai_summary TEXT,
  ai_visual_evidence TEXT,
  ai_missing_info_json TEXT NOT NULL DEFAULT '[]',
  ai_manually_corrected INTEGER NOT NULL DEFAULT 0,
  ai_model_used TEXT,
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  ai_suggested_severity TEXT,
  public_safety_risk TEXT NOT NULL DEFAULT 'medium' CHECK (public_safety_risk IN ('low', 'medium', 'high')),
  priority_score INTEGER NOT NULL DEFAULT 50,
  priority_band TEXT NOT NULL DEFAULT 'medium' CHECK (priority_band IN ('low', 'medium', 'high', 'urgent')),
  priority_breakdown_json TEXT NOT NULL,
  priority_verified_by_admin INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN (
    'submitted', 'under_review', 'assigned', 'in_progress',
    'pending_verification', 'resolved', 'verified_closed',
    'rejected', 'duplicate_merged'
  )),
  merged_into_id TEXT REFERENCES complaints(id) ON DELETE SET NULL,
  recurrence_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  embedding_json TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  acknowledged_at TEXT,
  resolved_at TEXT,
  verified_closed_at TEXT
);

CREATE TABLE IF NOT EXISTS complaint_images (
  id TEXT PRIMARY KEY,
  complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  role_type TEXT NOT NULL DEFAULT 'initial' CHECK (role_type IN ('initial', 'progress', 'before', 'after', 'resolution')),
  storage_filename TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  caption TEXT,
  is_sample_asset INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assignments (
  id TEXT PRIMARY KEY,
  complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  officer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  assigned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  assigned_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS status_history (
  id TEXT PRIMARY KEY,
  complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  changed_by_name TEXT NOT NULL,
  changed_by_role TEXT NOT NULL,
  note TEXT,
  is_internal INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS duplicate_relationships (
  id TEXT PRIMARY KEY,
  primary_complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  duplicate_complaint_id TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  similarity_score REAL NOT NULL,
  distance_meters INTEGER NOT NULL,
  detection_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'flagged' CHECK (status IN ('flagged', 'confirmed_merged', 'dismissed')),
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  UNIQUE(primary_complaint_id, duplicate_complaint_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  complaint_id TEXT REFERENCES complaints(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info' CHECK (type IN ('info', 'assignment', 'status', 'resolution', 'duplicate', 'feedback')),
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  complaint_id TEXT NOT NULL UNIQUE REFERENCES complaints(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  outcome_verified INTEGER NOT NULL DEFAULT 1,
  comment TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT,
  created_at TEXT NOT NULL
);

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
`;

const DEFAULT_DEPARTMENTS: Array<{
  id: string;
  name: string;
  code: string;
  description: string;
  categories: IssueCategory[];
  contactEmail: string;
  ackHours: number;
  resolveHours: number;
}> = [
  {
    id: 'dept-roads',
    name: 'Roads & Pavements',
    code: 'ROADS',
    description: 'Asphalt patching, potholes, speed breakers, curbs, and internal avenues.',
    categories: ['pothole_road'],
    contactEmail: 'roads-pilot@example.org',
    ackHours: 12,
    resolveHours: 72,
  },
  {
    id: 'dept-sanitation',
    name: 'Sanitation & Waste Management',
    code: 'SAN',
    description: 'Bin clearance, segregated waste pickup, sweeping, and litter hotspots.',
    categories: ['garbage'],
    contactEmail: 'sanitation-pilot@example.org',
    ackHours: 6,
    resolveHours: 24,
  },
  {
    id: 'dept-water',
    name: 'Water Supply & Plumbing',
    code: 'WATER',
    description: 'Distribution line leaks, valve repairs, overhead tank overflows, and standposts.',
    categories: ['water_leakage'],
    contactEmail: 'water-pilot@example.org',
    ackHours: 4,
    resolveHours: 24,
  },
  {
    id: 'dept-electrical',
    name: 'Electrical & Streetlighting',
    code: 'ELEC',
    description: 'Streetlamp poles, LED luminaires, timer panels, and walkway illumination.',
    categories: ['streetlight'],
    contactEmail: 'electrical-pilot@example.org',
    ackHours: 12,
    resolveHours: 48,
  },
  {
    id: 'dept-drainage',
    name: 'Storm Drainage & Sewerage',
    code: 'DRAIN',
    description: 'Stormwater grates, silt desilting, open manhole covers, and waterlogging.',
    categories: ['blocked_drainage', 'open_manhole'],
    contactEmail: 'drainage-pilot@example.org',
    ackHours: 4,
    resolveHours: 36,
  },
  {
    id: 'dept-infra',
    name: 'Public Works & Facilities',
    code: 'INFRA',
    description: 'Footpaths, railings, signage, boundary walls, seating, and civic fixtures.',
    categories: ['damaged_infrastructure'],
    contactEmail: 'facilities-pilot@example.org',
    ackHours: 24,
    resolveHours: 96,
  },
];

export function initDatabase(dbPath: string = DEFAULT_DB_PATH, options?: { seedDemo?: boolean }): AppDb {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA_SQL);

  const now = new Date().toISOString();
  const insertDept = db.prepare(`
    INSERT OR IGNORE INTO departments (
      id, name, code, description, default_categories_json, contact_email,
      sla_ack_hours, sla_resolve_hours, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  for (const dept of DEFAULT_DEPARTMENTS) {
    insertDept.run(
      dept.id,
      dept.name,
      dept.code,
      dept.description,
      JSON.stringify(dept.categories),
      dept.contactEmail,
      dept.ackHours,
      dept.resolveHours,
      now,
    );
  }

  // Load clearly-labeled, non-PII sample pilot records once on an empty database if requested.
  // Contains ZERO user login accounts and ZERO passwords.
  if (options?.seedDemo !== false) {
    const existingTotal = db.prepare('SELECT COUNT(*) AS count FROM complaints').get() as { count: number };
    if (existingTotal.count === 0) {
      loadDemoPilotData(db);
    }
  }

  return db;
}

export function generateRefCode(db: AppDb, isDemo = false): string {
  const year = new Date().getUTCFullYear();
  const prefix = isDemo ? `CP-DEMO-${year}` : `CP-${year}`;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const num = crypto.randomInt(1000, 9999);
    const candidate = `${prefix}-${num}`;
    const exists = db.prepare('SELECT 1 FROM complaints WHERE ref_code = ?').get(candidate);
    if (!exists) return candidate;
  }
  return `${prefix}-${Date.now().toString().slice(-6)}`;
}

export function logAudit(
  db: AppDb,
  params: {
    actorId: string | null;
    actorName: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId?: string | null;
    details?: Record<string, unknown>;
    ipHash?: string | null;
  },
): void {
  db.prepare(`
    INSERT INTO audit_logs (
      id, actor_id, actor_name, actor_role, action, entity_type, entity_id, details_json, ip_hash, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(),
    params.actorId,
    params.actorName,
    params.actorRole,
    params.action,
    params.entityType,
    params.entityId ?? null,
    JSON.stringify(params.details ?? {}),
    params.ipHash ?? null,
    new Date().toISOString(),
  );
}

export function createNotification(
  db: AppDb,
  params: {
    userId: string;
    complaintId?: string | null;
    title: string;
    message: string;
    type?: 'info' | 'assignment' | 'status' | 'resolution' | 'duplicate' | 'feedback';
  },
): void {
  db.prepare(`
    INSERT INTO notifications (id, user_id, complaint_id, title, message, type, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    crypto.randomUUID(),
    params.userId,
    params.complaintId ?? null,
    params.title,
    params.message,
    params.type ?? 'info',
    new Date().toISOString(),
  );
}

interface DemoSeedSpec {
  id: string;
  refCode: string;
  title: string;
  description: string;
  originalLanguage: string;
  originalDescription: string | null;
  category: IssueCategory;
  aiPredictedCategory: IssueCategory;
  aiConfidence: number;
  aiSummary: string;
  aiVisualEvidence: string;
  aiMissingInfo: string[];
  severity: Severity;
  safetyRisk: SafetyRisk;
  locationContext: LocationContext;
  status: ComplaintStatus;
  departmentId: string;
  lat: number;
  lng: number;
  address: string;
  landmark: string;
  wardZone: string;
  hoursAgoCreated: number;
  hoursAgoAck?: number;
  hoursAgoResolved?: number;
  hoursAgoVerified?: number;
  recurrenceCount: number;
  duplicateCount: number;
  images: Array<{ roleType: 'initial' | 'after' | 'resolution'; url: string; caption: string }>;
  feedback?: { rating: number; outcomeVerified: boolean; comment: string };
}

function isoHoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3600 * 1000).toISOString();
}

/**
 * Inserts 8 clearly-labeled sample pilot records (is_demo = 1) centered on a
 * sample university/residential pilot campus in Pune. Never creates login accounts.
 */
export function loadDemoPilotData(db: AppDb): { inserted: number } {
  clearDemoPilotData(db);

  const specs: DemoSeedSpec[] = [
    {
      id: 'demo-cmp-1',
      refCode: 'CP-DEMO-2026-1001',
      title: 'Deep water-filled pothole near South Gate clinic crossing',
      description:
        'A wide pothole roughly 0.6 m across has opened along the inner lane facing the campus health centre. Rainwater hides its depth and two-wheelers routinely swerve into oncoming traffic.',
      originalLanguage: 'en',
      originalDescription: null,
      category: 'pothole_road',
      aiPredictedCategory: 'pothole_road',
      aiConfidence: 0.94,
      aiSummary: 'Sample pilot entry: deep waterlogged asphalt pothole creating swerve hazard near clinic crossing.',
      aiVisualEvidence: 'Visible circular bitumen failure with cracked perimeter edges holding standing rainwater next to concrete curb.',
      aiMissingInfo: ['Approximate depth in centimeters after drainage'],
      severity: 'high',
      safetyRisk: 'high',
      locationContext: 'school_hospital_zone',
      status: 'under_review',
      departmentId: 'dept-roads',
      lat: 18.5293,
      lng: 73.8562,
      address: 'South Gate Avenue, Sample Pilot Campus',
      landmark: 'Opposite Health Centre entrance',
      wardZone: 'Zone A — Academic South',
      hoursAgoCreated: 18,
      hoursAgoAck: 14,
      recurrenceCount: 1,
      duplicateCount: 0,
      images: [
        {
          roleType: 'initial',
          url: SAMPLE_ASSETS.pothole,
          caption: 'Sample illustration: rainwater-filled pothole near lane curb',
        },
      ],
    },
    {
      id: 'demo-cmp-2',
      refCode: 'CP-DEMO-2026-1002',
      title: 'Road damage at clinic gate — similar pothole report',
      description:
        'Big broken patch on the asphalt road right outside the health centre gate. Bikes are slipping whenever it fills with water.',
      originalLanguage: 'hi',
      originalDescription:
        'हेल्थ सेंटर गेट के ठीक बाहर सड़क पर बड़ा गड्ढा हो गया है। पानी भरने पर दोपहिया वाहन फिसल रहे हैं।',
      category: 'pothole_road',
      aiPredictedCategory: 'pothole_road',
      aiConfidence: 0.91,
      aiSummary: 'Sample pilot entry (translated from Hindi): pothole reported immediately outside health centre gate; likely overlaps CP-DEMO-2026-1001.',
      aiVisualEvidence: 'No photograph attached to this secondary report.',
      aiMissingInfo: ['Photo showing current lane width impacted'],
      severity: 'high',
      safetyRisk: 'high',
      locationContext: 'school_hospital_zone',
      status: 'submitted',
      departmentId: 'dept-roads',
      lat: 18.5295,
      lng: 73.8564,
      address: 'Health Centre Gate Road, Sample Pilot Campus',
      landmark: '20 m from South Gate turn',
      wardZone: 'Zone A — Academic South',
      hoursAgoCreated: 9,
      recurrenceCount: 1,
      duplicateCount: 0,
      images: [],
    },
    {
      id: 'demo-cmp-3',
      refCode: 'CP-DEMO-2026-1003',
      title: 'Continuous leak from roadside water supply valve',
      description:
        'Clear drinking water has been streaming continuously from a rusted cast-iron valve assembly beside the Hostel Block C boundary wall since early morning, pooling along the asphalt edge.',
      originalLanguage: 'en',
      originalDescription: null,
      category: 'water_leakage',
      aiPredictedCategory: 'water_leakage',
      aiConfidence: 0.96,
      aiSummary: 'Sample pilot entry: active pressurized leak at roadside water distribution valve near Hostel Block C.',
      aiVisualEvidence: 'Steady stream of clear water escaping corroded flange valve beside compound wall, wetting adjacent asphalt.',
      aiMissingInfo: ['Whether upstream supply pressure inside Block C has dropped'],
      severity: 'high',
      safetyRisk: 'medium',
      locationContext: 'residential',
      status: 'in_progress',
      departmentId: 'dept-water',
      lat: 18.5321,
      lng: 73.8541,
      address: 'Hostel Block C East Lane, Sample Pilot Campus',
      landmark: 'Beside north compound wall meter box',
      wardZone: 'Zone B — North Hostels',
      hoursAgoCreated: 28,
      hoursAgoAck: 25,
      recurrenceCount: 2,
      duplicateCount: 0,
      images: [
        {
          roleType: 'initial',
          url: SAMPLE_ASSETS.waterLeak,
          caption: 'Sample illustration: active leak from roadside pipeline valve',
        },
      ],
    },
    {
      id: 'demo-cmp-4',
      refCode: 'CP-DEMO-2026-1004',
      title: 'Tilted unlit streetlamp pole along library walkway',
      description:
        'The metallic LED lamp pole on the main pedestrian footpath toward the central library is leaning with a cracked, hanging lamp head and exposed wires.',
      originalLanguage: 'en',
      originalDescription: null,
      category: 'streetlight',
      aiPredictedCategory: 'streetlight',
      aiConfidence: 0.95,
      aiSummary: 'Sample pilot entry: leaning metallic LED streetlight with broken fixture and exposed wiring along evening walkway.',
      aiVisualEvidence: 'Tilted galvanized pole with shattered LED housing and loose dangling wire leads at dusk.',
      aiMissingInfo: ['Pole identification number stenciled on base plate'],
      severity: 'critical',
      safetyRisk: 'high',
      locationContext: 'main_arterial',
      status: 'assigned',
      departmentId: 'dept-electrical',
      lat: 18.5308,
      lng: 73.8579,
      address: 'Central Library Pedestrian Mall, Sample Pilot Campus',
      landmark: 'Near Banyan seating plaza',
      wardZone: 'Zone C — Central Plaza',
      hoursAgoCreated: 14,
      hoursAgoAck: 11,
      recurrenceCount: 0,
      duplicateCount: 0,
      images: [
        {
          roleType: 'initial',
          url: SAMPLE_ASSETS.streetlight,
          caption: 'Sample illustration: tilted pole with damaged LED lamp head',
        },
      ],
    },
    {
      id: 'demo-cmp-5',
      refCode: 'CP-DEMO-2026-1005',
      title: 'Uncovered stormwater inspection chamber near cycle stand',
      description:
        'A square concrete cover over the corner inspection chamber beside the canteen cycle stand is cracked and displaced, leaving a narrow open drop along the walkway edge.',
      originalLanguage: 'mr',
      originalDescription:
        'कॅन्टीन सायकल स्टँडजवळील कॉर्नर चेंबरचे झाकण तुटले आहे आणि बाजूला सरकले आहे. पादचाऱ्यांसाठी धोका आहे.',
      category: 'open_manhole',
      aiPredictedCategory: 'open_manhole',
      aiConfidence: 0.89,
      aiSummary: 'Sample pilot entry (translated from Marathi): displaced broken inspection chamber cover creating pedestrian fall hazard beside canteen.',
      aiVisualEvidence: 'No photograph attached; hazard text indicates uncovered utility pit.',
      aiMissingInfo: ['Photograph with approximate opening width', 'Whether temporary barricade cone is placed'],
      severity: 'critical',
      safetyRisk: 'high',
      locationContext: 'commercial',
      status: 'assigned',
      departmentId: 'dept-drainage',
      lat: 18.5301,
      lng: 73.8591,
      address: 'Main Canteen Service Corner, Sample Pilot Campus',
      landmark: 'East cycle parking rack',
      wardZone: 'Zone C — Central Plaza',
      hoursAgoCreated: 6,
      hoursAgoAck: 4,
      recurrenceCount: 0,
      duplicateCount: 0,
      images: [],
    },
    {
      id: 'demo-cmp-6',
      refCode: 'CP-DEMO-2026-1006',
      title: 'Overflowing waste collection bins outside mess rear lane',
      description:
        'Both wet-and-dry community waste bins at the Hostel Block A rear collection point are full with extra bagged refuse stacked beside the curb after Sunday cleanup.',
      originalLanguage: 'en',
      originalDescription: null,
      category: 'garbage',
      aiPredictedCategory: 'garbage',
      aiConfidence: 0.88,
      aiSummary: 'Sample pilot entry: overflowing communal waste point requiring extra haulage round near Hostel Block A.',
      aiVisualEvidence: 'No photograph attached to this sample entry.',
      aiMissingInfo: ['Photo showing whether access lane for collection cart is clear'],
      severity: 'medium',
      safetyRisk: 'low',
      locationContext: 'residential',
      status: 'pending_verification',
      departmentId: 'dept-sanitation',
      lat: 18.5329,
      lng: 73.8553,
      address: 'Hostel Block A Service Bay, Sample Pilot Campus',
      landmark: 'Rear entry gate next to mess store',
      wardZone: 'Zone B — North Hostels',
      hoursAgoCreated: 42,
      hoursAgoAck: 39,
      recurrenceCount: 1,
      duplicateCount: 0,
      images: [],
    },
    {
      id: 'demo-cmp-7',
      refCode: 'CP-DEMO-2026-1007',
      title: 'Clogged stormwater grate and cracked apron on East Avenue',
      description:
        'Leaves and construction silt blocked the cast-iron stormwater grate along East Avenue, causing slow runoff and crumbling asphalt around the frame.',
      originalLanguage: 'en',
      originalDescription: null,
      category: 'blocked_drainage',
      aiPredictedCategory: 'blocked_drainage',
      aiConfidence: 0.92,
      aiSummary: 'Sample pilot entry: desilted grate and resurfaced surrounding asphalt apron verified closed.',
      aiVisualEvidence: 'Post-repair photograph shows clear grate slots and fresh compacted asphalt surround.',
      aiMissingInfo: [],
      severity: 'medium',
      safetyRisk: 'medium',
      locationContext: 'main_arterial',
      status: 'verified_closed',
      departmentId: 'dept-drainage',
      lat: 18.5284,
      lng: 73.8588,
      address: 'East Academic Avenue, Sample Pilot Campus',
      landmark: 'Adjacent to Mechanical Workshop',
      wardZone: 'Zone D — East Labs',
      hoursAgoCreated: 120,
      hoursAgoAck: 115,
      hoursAgoResolved: 84,
      hoursAgoVerified: 78,
      recurrenceCount: 0,
      duplicateCount: 0,
      images: [
        {
          roleType: 'resolution',
          url: SAMPLE_ASSETS.drainageAfter,
          caption: 'Sample illustration: cleared stormwater grate and patched asphalt surround',
        },
      ],
      feedback: {
        rating: 5,
        outcomeVerified: true,
        comment: 'Grate is completely clear and the curb edge has been resurfaced cleanly.',
      },
    },
    {
      id: 'demo-cmp-8',
      refCode: 'CP-DEMO-2026-1008',
      title: 'Loose pedestrian handrail along sports complex steps',
      description:
        'Two anchor bolts on the steel handrail descending toward the basketball court have worked loose, causing the railing to wobble when held.',
      originalLanguage: 'en',
      originalDescription: null,
      category: 'damaged_infrastructure',
      aiPredictedCategory: 'damaged_infrastructure',
      aiConfidence: 0.87,
      aiSummary: 'Sample pilot entry: loosened steel stair handrail bolts near basketball court resolved for review.',
      aiVisualEvidence: 'No photograph attached to this sample entry.',
      aiMissingInfo: [],
      severity: 'medium',
      safetyRisk: 'medium',
      locationContext: 'low_traffic',
      status: 'resolved',
      departmentId: 'dept-infra',
      lat: 18.5276,
      lng: 73.8549,
      address: 'Sports Complex West Steps, Sample Pilot Campus',
      landmark: 'Upper landing above Court 2',
      wardZone: 'Zone D — East Labs',
      hoursAgoCreated: 92,
      hoursAgoAck: 86,
      hoursAgoResolved: 50,
      recurrenceCount: 0,
      duplicateCount: 0,
      images: [],
      feedback: {
        rating: 4,
        outcomeVerified: true,
        comment: 'Anchor bolts tightened and repainted; feels sturdy now.',
      },
    },
  ];

  const insertLoc = db.prepare(`
    INSERT INTO locations (
      id, latitude, longitude, approx_latitude, approx_longitude,
      address, landmark, ward_zone, location_context, share_exact_publicly, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);

  const insertCmp = db.prepare(`
    INSERT INTO complaints (
      id, ref_code, reporter_id, demo_reporter_label, location_id, department_id, assigned_officer_id,
      title, description, original_language, original_description, category,
      ai_predicted_category, ai_confidence, ai_summary, ai_visual_evidence, ai_missing_info_json,
      ai_manually_corrected, ai_model_used, severity, ai_suggested_severity, public_safety_risk,
      priority_score, priority_band, priority_breakdown_json, priority_verified_by_admin,
      status, recurrence_count, duplicate_count, is_demo,
      created_at, updated_at, acknowledged_at, resolved_at, verified_closed_at
    ) VALUES (
      ?, ?, NULL, 'Campus Pilot Resident (Sample)', ?, ?, NULL,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      0, 'sample-pilot-dataset', ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, 1,
      ?, ?, ?, ?, ?
    )
  `);

  const insertImg = db.prepare(`
    INSERT INTO complaint_images (
      id, complaint_id, uploaded_by, role_type, storage_filename, original_name,
      mime_type, size_bytes, caption, is_sample_asset, created_at
    ) VALUES (?, ?, NULL, ?, ?, ?, 'image/jpeg', 0, ?, 1, ?)
  `);

  const insertHistory = db.prepare(`
    INSERT INTO status_history (
      id, complaint_id, from_status, to_status, changed_by, changed_by_name,
      changed_by_role, note, is_internal, created_at
    ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 0, ?)
  `);

  const insertFeedback = db.prepare(`
    INSERT INTO feedback (id, complaint_id, user_id, rating, outcome_verified, comment, created_at)
    VALUES (?, ?, NULL, ?, ?, ?, ?)
  `);

  const insertDup = db.prepare(`
    INSERT INTO duplicate_relationships (
      id, primary_complaint_id, duplicate_complaint_id, similarity_score,
      distance_meters, detection_method, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'flagged', ?)
  `);

  db.exec('BEGIN');
  try {
    for (const spec of specs) {
      const createdAt = isoHoursAgo(spec.hoursAgoCreated);
      const ackAt = spec.hoursAgoAck !== undefined ? isoHoursAgo(spec.hoursAgoAck) : null;
      const resolvedAt = spec.hoursAgoResolved !== undefined ? isoHoursAgo(spec.hoursAgoResolved) : null;
      const verifiedAt = spec.hoursAgoVerified !== undefined ? isoHoursAgo(spec.hoursAgoVerified) : null;
      const updatedAt = verifiedAt || resolvedAt || ackAt || createdAt;
      const locId = `loc-${spec.id}`;

      const priority = calculatePriority({
        category: spec.category,
        severity: spec.severity,
        safetyRisk: spec.safetyRisk,
        locationContext: spec.locationContext,
        nearbySameCategoryCount: spec.recurrenceCount,
        duplicateCount: spec.duplicateCount,
        hoursPending: spec.hoursAgoCreated,
      });

      insertLoc.run(
        locId,
        spec.lat,
        spec.lng,
        roundCoordinateForPrivacy(spec.lat),
        roundCoordinateForPrivacy(spec.lng),
        spec.address,
        spec.landmark,
        spec.wardZone,
        spec.locationContext,
        createdAt,
      );

      insertCmp.run(
        spec.id,
        spec.refCode,
        locId,
        spec.departmentId,
        spec.title,
        spec.description,
        spec.originalLanguage,
        spec.originalDescription,
        spec.category,
        spec.aiPredictedCategory,
        spec.aiConfidence,
        spec.aiSummary,
        spec.aiVisualEvidence,
        JSON.stringify(spec.aiMissingInfo),
        spec.severity,
        spec.severity,
        spec.safetyRisk,
        priority.score,
        priority.band,
        JSON.stringify(priority),
        spec.status !== 'submitted' ? 1 : 0,
        spec.status,
        spec.recurrenceCount,
        spec.duplicateCount,
        createdAt,
        updatedAt,
        ackAt,
        resolvedAt,
        verifiedAt,
      );

      for (const img of spec.images) {
        insertImg.run(
          crypto.randomUUID(),
          spec.id,
          img.roleType,
          img.url,
          path.basename(img.url),
          img.caption,
          img.roleType === 'resolution' ? (resolvedAt || createdAt) : createdAt,
        );
      }

      insertHistory.run(
        crypto.randomUUID(),
        spec.id,
        null,
        'submitted',
        'Sample Pilot Dataset',
        'citizen',
        'Sample pilot demonstration record created for workflow evaluation.',
        createdAt,
      );
      if (ackAt && spec.status !== 'submitted') {
        insertHistory.run(
          crypto.randomUUID(),
          spec.id,
          'submitted',
          spec.status === 'under_review' ? 'under_review' : 'assigned',
          'Pilot Coordinator (Sample)',
          'admin',
          'Reviewed triage priority and routed to responsible pilot team.',
          ackAt,
        );
      }
      if (spec.status === 'in_progress') {
        insertHistory.run(
          crypto.randomUUID(),
          spec.id,
          'assigned',
          'in_progress',
          'Field Technician (Sample)',
          'field_officer',
          'Crew on site isolating main branch valve and inspecting flange gasket.',
          isoHoursAgo(Math.max(1, (spec.hoursAgoAck ?? 10) - 6)),
        );
      }
      if (spec.status === 'pending_verification') {
        insertHistory.run(
          crypto.randomUUID(),
          spec.id,
          'assigned',
          'pending_verification',
          'Sanitation Team (Sample)',
          'field_officer',
          'Extra pickup round completed; area swept and awaiting admin sign-off.',
          isoHoursAgo(12),
        );
      }
      if (resolvedAt) {
        insertHistory.run(
          crypto.randomUUID(),
          spec.id,
          'in_progress',
          'resolved',
          'Pilot Coordinator (Sample)',
          'admin',
          'Repair confirmed and marked resolved pending citizen verification.',
          resolvedAt,
        );
      }
      if (verifiedAt) {
        insertHistory.run(
          crypto.randomUUID(),
          spec.id,
          'resolved',
          'verified_closed',
          'Campus Pilot Resident (Sample)',
          'citizen',
          'Outcome verified and report closed.',
          verifiedAt,
        );
      }

      if (spec.feedback) {
        insertFeedback.run(
          crypto.randomUUID(),
          spec.id,
          spec.feedback.rating,
          spec.feedback.outcomeVerified ? 1 : 0,
          spec.feedback.comment,
          verifiedAt || resolvedAt || updatedAt,
        );
      }
    }

    // Link CP-DEMO-2026-1002 as a flagged potential duplicate of CP-DEMO-2026-1001 (~31m apart).
    insertDup.run(
      'demo-dup-1',
      'demo-cmp-1',
      'demo-cmp-2',
      0.86,
      31,
      'proximity_lexical',
      isoHoursAgo(9),
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { inserted: specs.length };
}

export function clearDemoPilotData(db: AppDb): { deleted: number } {
  const countRow = db.prepare('SELECT COUNT(*) AS count FROM complaints WHERE is_demo = 1').get() as {
    count: number;
  };
  db.exec('BEGIN');
  try {
    db.prepare(`
      DELETE FROM locations
      WHERE id IN (SELECT location_id FROM complaints WHERE is_demo = 1)
    `).run();
    db.prepare('DELETE FROM complaints WHERE is_demo = 1').run();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { deleted: countRow.count };
}

export function findDefaultDepartmentForCategory(db: AppDb, category: IssueCategory): string | null {
  const rows = db
    .prepare('SELECT id, default_categories_json FROM departments WHERE is_active = 1')
    .all() as Array<{ id: string; default_categories_json: string }>;
  for (const row of rows) {
    try {
      const cats = JSON.parse(row.default_categories_json) as string[];
      if (Array.isArray(cats) && cats.includes(category)) {
        return row.id;
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return null;
}
