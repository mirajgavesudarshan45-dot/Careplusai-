import { z } from 'zod';
import {
  COMPLAINT_STATUSES,
  IMAGE_ROLES,
  ISSUE_CATEGORIES,
  LOCATION_CONTEXTS,
  SAFETY_RISKS,
  SEVERITIES,
  USER_ROLES,
} from './types.ts';

export const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name').max(100),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(160),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9+\-\s()]*$/, 'Enter a valid phone number')
    .optional()
    .or(z.literal('')),
  preferredLanguage: z.enum(['en', 'hi', 'mr', 'ta', 'te', 'kn', 'bn']).default('en'),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(160),
  password: z.string().min(1, 'Enter your password').max(128),
});

export const claimAdminSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter administrator name').max(100),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(160),
  password: z.string().min(10, 'Admin password must be at least 10 characters').max(128),
});

export const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9+\-\s()]*$/, 'Enter a valid phone number')
    .optional()
    .or(z.literal('')),
  preferredLanguage: z.enum(['en', 'hi', 'mr', 'ta', 'te', 'kn', 'bn']),
  defaultShareExactPublicly: z.boolean(),
  emailNotifications: z.boolean(),
  zone: z.string().trim().max(100).optional().or(z.literal('')),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter current password').max(128),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

export const createComplaintSchema = z.object({
  title: z.string().trim().min(5, 'Title must be at least 5 characters').max(140),
  description: z.string().trim().min(12, 'Provide at least 12 characters of detail').max(3000),
  originalLanguage: z.string().trim().min(2).max(40).default('en'),
  originalDescription: z.string().trim().max(3000).optional(),
  category: z.enum(ISSUE_CATEGORIES),
  severity: z.enum(SEVERITIES).default('medium'),
  publicSafetyRisk: z.enum(SAFETY_RISKS).default('medium'),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  address: z.string().trim().min(3, 'Enter street or building address').max(260),
  landmark: z.string().trim().max(160).optional().or(z.literal('')),
  wardZone: z.string().trim().min(2, 'Enter ward, block, or zone').max(100),
  locationContext: z.enum(LOCATION_CONTEXTS).default('residential'),
  shareExactPublicly: z.boolean().default(false),
  aiPredictedCategory: z.enum(ISSUE_CATEGORIES).optional().nullable(),
  aiConfidence: z.coerce.number().min(0).max(1).optional().nullable(),
  aiSummary: z.string().trim().max(600).optional().nullable(),
  aiVisualEvidence: z.string().trim().max(600).optional().nullable(),
  aiMissingInfo: z.array(z.string().trim().max(200)).max(6).optional(),
  aiSuggestedSeverity: z.enum(SEVERITIES).optional().nullable(),
  aiModelUsed: z.string().trim().max(80).optional().nullable(),
  flaggedDuplicates: z
    .array(
      z.object({
        complaintId: z.string().trim().min(1).max(80),
        similarityScore: z.number().min(0).max(1),
        distanceMeters: z.number().min(0).max(100000),
        method: z.enum(['embedding_geo', 'proximity_lexical']),
      }),
    )
    .max(5)
    .optional(),
});

export const updateComplaintSchema = z.object({
  title: z.string().trim().min(5).max(140).optional(),
  description: z.string().trim().min(12).max(3000).optional(),
  category: z.enum(ISSUE_CATEGORIES).optional(),
});

export const verifyTriageSchema = z.object({
  category: z.enum(ISSUE_CATEGORIES),
  severity: z.enum(SEVERITIES),
  publicSafetyRisk: z.enum(SAFETY_RISKS),
  locationContext: z.enum(LOCATION_CONTEXTS).optional(),
  note: z.string().trim().max(500).optional(),
});

export const statusUpdateSchema = z.object({
  status: z.enum(COMPLAINT_STATUSES),
  note: z.string().trim().max(1000).optional().or(z.literal('')),
  isInternal: z.boolean().optional().default(false),
});

export const assignComplaintSchema = z.object({
  departmentId: z.string().trim().min(1, 'Select a department').max(80),
  officerId: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
});

export const feedbackSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  outcomeVerified: z.boolean(),
  comment: z.string().trim().max(1000).optional().or(z.literal('')),
  requestReopen: z.boolean().optional().default(false),
});

export const imageUploadMetaSchema = z.object({
  roleType: z.enum(IMAGE_ROLES).default('progress'),
  caption: z.string().trim().max(240).optional().or(z.literal('')),
});

export const createDepartmentSchema = z.object({
  name: z.string().trim().min(2).max(100),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2)
    .max(16)
    .regex(/^[A-Z0-9_-]+$/, 'Use uppercase letters, numbers, hyphens, or underscores'),
  description: z.string().trim().min(5).max(400),
  defaultCategories: z.array(z.enum(ISSUE_CATEGORIES)).max(7),
  contactEmail: z.string().trim().email().max(160).optional().or(z.literal('')),
  slaAckHours: z.coerce.number().int().min(1).max(720),
  slaResolveHours: z.coerce.number().int().min(1).max(2160),
});

export const updateDepartmentSchema = createDepartmentSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export const adminCreateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().email().max(160),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9+\-\s()]*$/, 'Enter a valid phone number')
    .optional()
    .or(z.literal('')),
  role: z.enum(USER_ROLES),
  departmentId: z.string().trim().max(80).optional().nullable(),
  zone: z.string().trim().max(100).optional().or(z.literal('')),
});

export const adminUpdateUserSchema = z.object({
  role: z.enum(USER_ROLES).optional(),
  departmentId: z.string().trim().max(80).optional().nullable(),
  zone: z.string().trim().max(100).optional().nullable(),
  isActive: z.boolean().optional(),
});

export const mergeDuplicateSchema = z.object({
  relationshipId: z.string().trim().min(1).max(80).optional(),
  primaryComplaintId: z.string().trim().min(1).max(80),
  duplicateComplaintId: z.string().trim().min(1).max(80),
  note: z.string().trim().max(500).optional().or(z.literal('')),
});

/**
 * Neutralizes spreadsheet formula injection (CSV injection) and quotes per RFC 4180.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function isValidUuidFilename(filename: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i.test(
    filename,
  );
}
