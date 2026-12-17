export const ISSUE_CATEGORIES = [
  'pothole_road',
  'garbage',
  'water_leakage',
  'streetlight',
  'open_manhole',
  'blocked_drainage',
  'damaged_infrastructure',
] as const;

export type IssueCategory = (typeof ISSUE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<IssueCategory, string> = {
  pothole_road: 'Potholes & Damaged Roads',
  garbage: 'Garbage Accumulation',
  water_leakage: 'Water Leakage',
  streetlight: 'Broken Streetlights',
  open_manhole: 'Open Manholes',
  blocked_drainage: 'Blocked Drainage',
  damaged_infrastructure: 'Damaged Infrastructure',
};

export const CATEGORY_SHORT_LABELS: Record<IssueCategory, string> = {
  pothole_road: 'Roads',
  garbage: 'Garbage',
  water_leakage: 'Water Leak',
  streetlight: 'Streetlights',
  open_manhole: 'Open Manhole',
  blocked_drainage: 'Drainage',
  damaged_infrastructure: 'Infrastructure',
};

export const CATEGORY_DESCRIPTIONS: Record<IssueCategory, string> = {
  pothole_road: 'Deep potholes, cracked asphalt, broken speed breakers, or sunken road patches.',
  garbage: 'Overflowing waste bins, uncollected roadside trash, or illegal dumping.',
  water_leakage: 'Burst supply pipes, leaking roadside valves, or continuous drinking water waste.',
  streetlight: 'Unlit poles, flickering fixtures, damaged lamp heads, or dark pedestrian stretches.',
  open_manhole: 'Uncovered sewer chambers, broken inspection lids, or exposed utility pits.',
  blocked_drainage: 'Clogged stormwater grates, overflowing side drains, or localized waterlogging.',
  damaged_infrastructure: 'Broken footpaths, collapsed railings, damaged benches, or unsafe signage.',
};

export const COMPLAINT_STATUSES = [
  'submitted',
  'under_review',
  'assigned',
  'in_progress',
  'pending_verification',
  'resolved',
  'verified_closed',
  'rejected',
  'duplicate_merged',
] as const;

export type ComplaintStatus = (typeof COMPLAINT_STATUSES)[number];

export const STATUS_LABELS: Record<ComplaintStatus, string> = {
  submitted: 'Submitted',
  under_review: 'Under Review',
  assigned: 'Assigned',
  in_progress: 'In Progress',
  pending_verification: 'Pending Verification',
  resolved: 'Resolved',
  verified_closed: 'Verified Closed',
  rejected: 'Rejected',
  duplicate_merged: 'Merged Duplicate',
};

export const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const SEVERITY_LABELS: Record<Severity, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const SAFETY_RISKS = ['low', 'medium', 'high'] as const;
export type SafetyRisk = (typeof SAFETY_RISKS)[number];

export const SAFETY_RISK_LABELS: Record<SafetyRisk, string> = {
  low: 'Low safety risk',
  medium: 'Moderate safety risk',
  high: 'High safety risk',
};

export const LOCATION_CONTEXTS = [
  'low_traffic',
  'residential',
  'commercial',
  'main_arterial',
  'school_hospital_zone',
] as const;

export type LocationContext = (typeof LOCATION_CONTEXTS)[number];

export const LOCATION_CONTEXT_LABELS: Record<LocationContext, string> = {
  low_traffic: 'Low-traffic lane or park edge',
  residential: 'Residential street or hostel block',
  commercial: 'Market, canteen, or busy transit area',
  main_arterial: 'Main road or primary campus avenue',
  school_hospital_zone: 'Near school, clinic, or crossing',
};

export const PRIORITY_BANDS = ['low', 'medium', 'high', 'urgent'] as const;
export type PriorityBand = (typeof PRIORITY_BANDS)[number];

export const PRIORITY_BAND_LABELS: Record<PriorityBand, string> = {
  low: 'Low Priority',
  medium: 'Medium Priority',
  high: 'High Priority',
  urgent: 'Urgent (Suggested)',
};

export const USER_ROLES = ['citizen', 'field_officer', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  citizen: 'Citizen',
  field_officer: 'Field Officer',
  admin: 'Administrator',
};

export const IMAGE_ROLES = ['initial', 'progress', 'before', 'after', 'resolution'] as const;
export type ImageRole = (typeof IMAGE_ROLES)[number];

export const IMAGE_ROLE_LABELS: Record<ImageRole, string> = {
  initial: 'Reported evidence',
  before: 'Before work',
  progress: 'Work in progress',
  after: 'After work',
  resolution: 'Resolution evidence',
};

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'mr', label: 'Marathi (मराठी)' },
  { code: 'ta', label: 'Tamil (தமிழ்)' },
  { code: 'te', label: 'Telugu (తెలుగు)' },
  { code: 'kn', label: 'Kannada (ಕನ್ನಡ)' },
  { code: 'bn', label: 'Bengali (বাংলা)' },
] as const;

export const DATA_SCOPES = ['live', 'demo', 'all'] as const;
export type DataScope = (typeof DATA_SCOPES)[number];

export const ALLOWED_STATUS_TRANSITIONS: Record<ComplaintStatus, readonly ComplaintStatus[]> = {
  submitted: ['under_review', 'assigned', 'rejected', 'duplicate_merged'],
  under_review: ['assigned', 'in_progress', 'rejected', 'duplicate_merged'],
  assigned: ['in_progress', 'under_review', 'pending_verification', 'rejected', 'duplicate_merged'],
  in_progress: ['pending_verification', 'resolved', 'assigned'],
  pending_verification: ['resolved', 'verified_closed', 'in_progress'],
  resolved: ['verified_closed', 'in_progress'],
  verified_closed: ['in_progress'],
  rejected: ['under_review'],
  duplicate_merged: [],
};

export interface UserPublic {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
  departmentId: string | null;
  departmentName?: string | null;
  zone: string | null;
  preferredLanguage: string;
  defaultShareExactPublicly: boolean;
  emailNotifications: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface Department {
  id: string;
  name: string;
  code: string;
  description: string;
  defaultCategories: IssueCategory[];
  contactEmail: string | null;
  slaAckHours: number;
  slaResolveHours: number;
  isActive: boolean;
  createdAt: string;
}

export interface PriorityFactor {
  key: 'severity' | 'safetyRisk' | 'locationContext' | 'recurrence' | 'timePending';
  label: string;
  weight: number;
  rawScore: number;
  weightedScore: number;
  detail: string;
}

export interface PriorityBreakdown {
  score: number;
  band: PriorityBand;
  factors: PriorityFactor[];
  safetyFloorApplied: boolean;
  explanation: string;
  disclaimer: string;
}

export interface ComplaintLocation {
  id: string;
  latitude: number | null;
  longitude: number | null;
  approxLatitude: number;
  approxLongitude: number;
  address: string;
  landmark: string | null;
  wardZone: string;
  locationContext: LocationContext;
  shareExactPublicly: boolean;
  isApproximateOnly: boolean;
}

export interface ComplaintImage {
  id: string;
  complaintId: string;
  roleType: ImageRole;
  url: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  caption: string | null;
  isSampleAsset: boolean;
  createdAt: string;
}

export interface StatusHistoryEntry {
  id: string;
  complaintId: string;
  fromStatus: ComplaintStatus | null;
  toStatus: ComplaintStatus;
  changedByName: string;
  changedByRole: string;
  note: string | null;
  isInternal: boolean;
  createdAt: string;
}

export interface AssignmentRecord {
  id: string;
  complaintId: string;
  departmentId: string;
  departmentName: string;
  officerId: string | null;
  officerName: string | null;
  assignedByName: string;
  notes: string | null;
  isActive: boolean;
  assignedAt: string;
  completedAt: string | null;
}

export interface FeedbackRecord {
  id: string;
  complaintId: string;
  rating: number;
  outcomeVerified: boolean;
  comment: string | null;
  createdAt: string;
}

export interface DuplicateMatch {
  complaintId: string;
  refCode: string;
  title: string;
  category: IssueCategory;
  status: ComplaintStatus;
  wardZone: string;
  createdAt: string;
  distanceMeters: number;
  semanticSimilarity: number | null;
  lexicalSimilarity: number;
  sameCategory: boolean;
  combinedScore: number;
  method: 'embedding_geo' | 'proximity_lexical';
  isDemo: boolean;
}

export interface DuplicatePair {
  id: string;
  primaryComplaintId: string;
  primaryRefCode: string;
  primaryTitle: string;
  primaryCategory: IssueCategory;
  primaryStatus: ComplaintStatus;
  primaryWard: string;
  primaryCreatedAt: string;
  duplicateComplaintId: string;
  duplicateRefCode: string;
  duplicateTitle: string;
  duplicateCategory: IssueCategory;
  duplicateStatus: ComplaintStatus;
  duplicateWard: string;
  duplicateCreatedAt: string;
  similarityScore: number;
  distanceMeters: number;
  detectionMethod: string;
  status: 'flagged' | 'confirmed_merged' | 'dismissed';
  createdAt: string;
  reviewedAt: string | null;
}

export interface ComplaintRecord {
  id: string;
  refCode: string;
  title: string;
  description: string;
  originalLanguage: string;
  originalDescription: string | null;
  category: IssueCategory;
  aiPredictedCategory: IssueCategory | null;
  aiConfidence: number | null;
  aiSummary: string | null;
  aiVisualEvidence: string | null;
  aiMissingInfo: string[];
  aiManuallyCorrected: boolean;
  aiModelUsed: string | null;
  severity: Severity;
  aiSuggestedSeverity: Severity | null;
  publicSafetyRisk: SafetyRisk;
  priorityScore: number;
  priorityBand: PriorityBand;
  priorityBreakdown: PriorityBreakdown;
  priorityVerifiedByAdmin: boolean;
  status: ComplaintStatus;
  mergedIntoId: string | null;
  mergedIntoRefCode?: string | null;
  recurrenceCount: number;
  duplicateCount: number;
  isDemo: boolean;
  departmentId: string | null;
  departmentName: string | null;
  assignedOfficerId: string | null;
  assignedOfficerName: string | null;
  reporter?: {
    id: string | null;
    fullName: string;
    email?: string | null;
    phone?: string | null;
  } | null;
  location: ComplaintLocation;
  images?: ComplaintImage[];
  imageCount?: number;
  statusHistory?: StatusHistoryEntry[];
  assignments?: AssignmentRecord[];
  feedback?: FeedbackRecord | null;
  duplicates?: DuplicatePair[];
  createdAt: string;
  updatedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  verifiedClosedAt: string | null;
  canEdit?: boolean;
  canGiveFeedback?: boolean;
}

export interface PublicComplaintPin {
  id: string;
  refCode: string;
  title: string;
  category: IssueCategory;
  status: ComplaintStatus;
  severity: Severity;
  priorityScore: number;
  priorityBand: PriorityBand;
  latitude: number;
  longitude: number;
  isApproximate: boolean;
  wardZone: string;
  areaLabel: string;
  departmentName: string | null;
  isDemo: boolean;
  createdAt: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  complaintId: string | null;
  complaintRefCode: string | null;
  title: string;
  message: string;
  type: 'info' | 'assignment' | 'status' | 'resolution' | 'duplicate' | 'feedback';
  isRead: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export interface AiAnalysisResult {
  predictedCategory: IssueCategory;
  confidenceScore: number;
  alternativeCategories: Array<{ category: IssueCategory; score: number }>;
  visualEvidence: string;
  detectedLanguage: string;
  suggestedTitle: string;
  structuredDescription: string;
  adminSummary: string;
  missingInformation: string[];
  safetyHazards: string[];
  suggestedSeverity: Severity;
  publicSafetyRisk: SafetyRisk;
  reasoning: string;
  modelUsed: string;
  hasImage: boolean;
  priority: PriorityBreakdown;
}

export interface AnalyticsSummary {
  scope: DataScope;
  counts: {
    total: number;
    newReports: number;
    underReview: number;
    assigned: number;
    inProgress: number;
    pendingVerification: number;
    resolved: number;
    verifiedClosed: number;
    rejected: number;
    duplicateMerged: number;
    priorityHighOrUrgent: number;
    openTotal: number;
    liveTotalAllTime: number;
    demoTotalAllTime: number;
  };
  pilotMetrics: {
    avgAckHours: number | null;
    avgResolveHours: number | null;
    verifiedClosureRate: number | null;
    duplicateFrequencyRate: number | null;
    repeatIssueRate: number | null;
    avgSatisfactionRating: number | null;
    feedbackCount: number;
    aiCorrectionRate: number | null;
    aiAnalyzedCount: number;
  };
  byCategory: Array<{ category: IssueCategory; label: string; count: number; openCount: number }>;
  byStatus: Array<{ status: ComplaintStatus; label: string; count: number }>;
  byPriority: Array<{ band: PriorityBand; label: string; count: number }>;
  dailyTrend: Array<{ date: string; submitted: number; resolved: number }>;
  wardHotspots: Array<{
    wardZone: string;
    total: number;
    open: number;
    highPriority: number;
    topCategory: IssueCategory;
    centerLat: number;
    centerLng: number;
  }>;
  departmentWorkload: Array<{
    departmentId: string;
    name: string;
    assignedOpen: number;
    resolved: number;
    avgResolveHours: number | null;
  }>;
}

export interface BootstrapStatus {
  hasAdmin: boolean;
  passcodeConfigured: boolean;
  canClaimAdmin: boolean;
  aiConfigured: boolean;
  counts: {
    live: number;
    demo: number;
  };
}
