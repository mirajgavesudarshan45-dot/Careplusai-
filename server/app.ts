import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Express, NextFunction, Request, RequestHandler, Response } from 'express';
import multer from 'multer';
import { calculatePriority } from '../src/shared/priorityEngine.ts';
import {
  computeDuplicateScore,
  cosineSimilarity,
  haversineMeters,
  jaccardSimilarity,
  roundCoordinateForPrivacy,
} from '../src/shared/similarity.ts';
import {
  ALLOWED_STATUS_TRANSITIONS,
  COMPLAINT_STATUSES,
  DATA_SCOPES,
  ISSUE_CATEGORIES,
  PRIORITY_BANDS,
  STATUS_LABELS,
} from '../src/shared/types.ts';
import type {
  ComplaintStatus,
  DataScope,
  DuplicateMatch,
  IssueCategory,
  LocationContext,
  SafetyRisk,
  Severity,
  UserRole,
} from '../src/shared/types.ts';
import {
  adminCreateUserSchema,
  adminUpdateUserSchema,
  assignComplaintSchema,
  changePasswordSchema,
  claimAdminSchema,
  createComplaintSchema,
  createDepartmentSchema,
  feedbackSchema,
  imageUploadMetaSchema,
  isValidUuidFilename,
  loginSchema,
  mergeDuplicateSchema,
  profileUpdateSchema,
  registerSchema,
  statusUpdateSchema,
  updateComplaintSchema,
  updateDepartmentSchema,
  verifyTriageSchema,
} from '../src/shared/validation.ts';
import { AiServiceError, analyzeCivicReport, embedCivicReport, isAiConfigured } from './ai.ts';
import { computeAnalytics, exportComplaintsToCsv } from './analytics.ts';
import {
  DEFAULT_DB_PATH,
  DEFAULT_UPLOADS_DIR,
  getAdminPasscode,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_UPLOAD,
  SESSION_TTL_MS,
} from './config.ts';
import {
  clearDemoPilotData,
  createNotification,
  findDefaultDepartmentForCategory,
  generateRefCode,
  initDatabase,
  loadDemoPilotData,
  logAudit,
} from './db.ts';
import type { AppDb } from './db.ts';
import {
  COMPLAINT_SELECT_SQL,
  hydrateComplaintDetail,
  mapAuditLog,
  mapComplaintSummary,
  mapDepartment,
  mapDuplicatePair,
  mapNotification,
  mapPublicPin,
  mapUserPublic,
} from './mappers.ts';
import type { DbUserRow } from './mappers.ts';
import {
  createRateLimiter,
  generateSessionToken,
  hashIp,
  hashPassword,
  hashToken,
  sanitizeDisplayFilename,
  saveValidatedImage,
  timingSafeStringEqual,
  validateImageBuffer,
  verifyPassword,
} from './security.ts';

interface AuthedRequest extends Request {
  user?: DbUserRow;
  sessionTokenHash?: string;
}

export interface CreateAppOptions {
  dbPath?: string;
  uploadsDir?: string;
  disableRateLimit?: boolean;
  seedDemo?: boolean;
}

export interface CreatedApp {
  app: Express;
  db: AppDb;
  uploadsDir: string;
  close: () => void;
}

function parseScope(raw: unknown, fallback: DataScope = 'live'): DataScope {
  const value = String(raw || fallback).toLowerCase();
  return (DATA_SCOPES as readonly string[]).includes(value) ? (value as DataScope) : fallback;
}

function zodErrorMessage(error: { issues: Array<{ message: string; path: PropertyKey[] }> }): string {
  const first = error.issues[0];
  if (!first) return 'Invalid input.';
  const field = first.path.length > 0 ? `${first.path.map(String).join('.')}: ` : '';
  return `${field}${first.message}`;
}

function wrapMulter(handler: RequestHandler): RequestHandler {
  return (req, res, next) => {
    handler(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(400).json({ error: 'Each image must be 5 MB or smaller.' });
          return;
        }
        if (err.code === 'LIMIT_FILE_COUNT') {
          res.status(400).json({ error: `Upload up to ${MAX_IMAGES_PER_UPLOAD} images at a time.` });
          return;
        }
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(400).json({ error: 'Invalid file upload payload.' });
    });
  };
}

export function createApp(options: CreateAppOptions = {}): CreatedApp {
  const dbPath = options.dbPath ?? DEFAULT_DB_PATH;
  const uploadsDir = path.resolve(options.uploadsDir ?? DEFAULT_UPLOADS_DIR);
  fs.mkdirSync(uploadsDir, { recursive: true });
  const db = initDatabase(dbPath, { seedDemo: options.seedDemo });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers safe for AI Studio iframe hosting (no X-Frame-Options).
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self)');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_IMAGE_BYTES,
      files: MAX_IMAGES_PER_UPLOAD,
    },
  });

  const rateLimitGeneral = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 240,
    bucket: 'api',
    disabled: options.disableRateLimit,
  });
  const rateLimitAuth = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 30,
    bucket: 'auth',
    disabled: options.disableRateLimit,
  });
  const rateLimitAi = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 40,
    bucket: 'ai',
    disabled: options.disableRateLimit,
  });
  const rateLimitSubmit = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    maxRequests: 30,
    bucket: 'submit',
    disabled: options.disableRateLimit,
  });

  app.use('/api', rateLimitGeneral);

  function loadUserByToken(req: AuthedRequest): DbUserRow | null {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) return null;
    const token = header.slice(7).trim();
    if (!token || token.length < 16) return null;
    const tokenHash = hashToken(token);
    const now = new Date().toISOString();
    const row = db
      .prepare(
        `SELECT u.*, d.name AS department_name
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN departments d ON d.id = u.department_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1`,
      )
      .get(tokenHash, now) as DbUserRow | undefined;
    if (!row) return null;
    req.user = row;
    req.sessionTokenHash = tokenHash;
    return row;
  }

  function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
    loadUserByToken(req);
    next();
  }

  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
    const user = loadUserByToken(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    next();
  }

  function requireRole(...roles: UserRole[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction): void => {
      const user = loadUserByToken(req);
      if (!user) {
        res.status(401).json({ error: 'Authentication required. Please sign in.' });
        return;
      }
      if (!roles.includes(user.role)) {
        res.status(403).json({ error: 'You do not have permission to perform this action.' });
        return;
      }
      next();
    };
  }

  function createSession(userId: string): { token: string; expiresAt: string } {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
    const token = generateSessionToken();
    const tokenHash = hashToken(token);
    // Clean expired sessions opportunistically.
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
    db.prepare(
      'INSERT INTO sessions (id, token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(crypto.randomUUID(), tokenHash, userId, expiresAt, now.toISOString());
    return { token, expiresAt };
  }

  function getUserById(userId: string): DbUserRow | null {
    const row = db
      .prepare(
        `SELECT u.*, d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.id = ?`,
      )
      .get(userId) as DbUserRow | undefined;
    return row ?? null;
  }

  function countNearbySameCategory(
    category: IssueCategory,
    lat: number,
    lng: number,
    isDemo: number,
    excludeId?: string,
  ): number {
    const rows = db
      .prepare(
        `SELECT c.id, l.latitude, l.longitude
         FROM complaints c
         JOIN locations l ON l.id = c.location_id
         WHERE c.category = ? AND c.is_demo = ? AND c.status NOT IN ('rejected', 'duplicate_merged')`,
      )
      .all(category, isDemo) as Array<{ id: string; latitude: number; longitude: number }>;
    let count = 0;
    for (const r of rows) {
      if (excludeId && r.id === excludeId) continue;
      if (haversineMeters(lat, lng, r.latitude, r.longitude) <= 250) {
        count += 1;
      }
    }
    return count;
  }

  function notifyAdmins(complaintId: string, title: string, message: string, type: 'info' | 'duplicate' | 'feedback' | 'status' = 'info'): void {
    const admins = db
      .prepare("SELECT id FROM users WHERE role = 'admin' AND is_active = 1")
      .all() as Array<{ id: string }>;
    for (const admin of admins) {
      createNotification(db, { userId: admin.id, complaintId, title, message, type });
    }
  }

  // ==================== HEALTH & PUBLIC ====================

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'CivicPulse AI' });
  });

  app.get('/api/auth/bootstrap-status', (_req, res) => {
    const adminRow = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get() as {
      count: number;
    };
    const counts = db
      .prepare(
        `SELECT
          SUM(CASE WHEN is_demo = 0 THEN 1 ELSE 0 END) AS live,
          SUM(CASE WHEN is_demo = 1 THEN 1 ELSE 0 END) AS demo
         FROM complaints`,
      )
      .get() as { live: number | null; demo: number | null };
    const passcodeConfigured = getAdminPasscode() !== null;
    const hasAdmin = adminRow.count > 0;
    res.json({
      hasAdmin,
      passcodeConfigured,
      canClaimAdmin: !hasAdmin && !passcodeConfigured,
      aiConfigured: isAiConfigured(),
      counts: {
        live: counts.live ?? 0,
        demo: counts.demo ?? 0,
      },
    });
  });

  app.get('/api/departments', (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM departments WHERE is_active = 1 ORDER BY name ASC')
      .all() as Array<Record<string, unknown>>;
    res.json({ departments: rows.map(mapDepartment) });
  });

  app.get('/api/analytics/public', (req, res) => {
    const scope = parseScope(req.query.scope, 'live');
    const summary = computeAnalytics(db, scope);
    res.json({
      scope: summary.scope,
      counts: summary.counts,
      pilotMetrics: summary.pilotMetrics,
      byCategory: summary.byCategory,
      byStatus: summary.byStatus,
      byPriority: summary.byPriority,
      dailyTrend: summary.dailyTrend,
      wardHotspots: summary.wardHotspots,
    });
  });

  app.get('/api/complaints/public', (req, res) => {
    const scope = parseScope(req.query.scope, 'all');
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const priority = typeof req.query.priority === 'string' ? req.query.priority : '';

    const clauses: string[] = ["c.status NOT IN ('rejected', 'duplicate_merged')"];
    const params: Array<string | number> = [];

    if (scope === 'live') clauses.push('c.is_demo = 0');
    else if (scope === 'demo') clauses.push('c.is_demo = 1');

    if ((ISSUE_CATEGORIES as readonly string[]).includes(category)) {
      clauses.push('c.category = ?');
      params.push(category);
    }
    if ((COMPLAINT_STATUSES as readonly string[]).includes(status)) {
      clauses.push('c.status = ?');
      params.push(status);
    }
    if ((PRIORITY_BANDS as readonly string[]).includes(priority)) {
      clauses.push('c.priority_band = ?');
      params.push(priority);
    }

    const rows = db
      .prepare(
        `SELECT
          c.id, c.ref_code, c.title, c.category, c.status, c.severity,
          c.priority_score, c.priority_band, c.is_demo, c.created_at,
          l.latitude, l.longitude, l.approx_latitude, l.approx_longitude,
          l.share_exact_publicly, l.ward_zone, l.address, l.landmark,
          d.name AS dept_name
         FROM complaints c
         JOIN locations l ON l.id = c.location_id
         LEFT JOIN departments d ON d.id = c.department_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY c.created_at DESC
         LIMIT 250`,
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json({ pins: rows.map(mapPublicPin) });
  });

  app.get('/api/complaints/track/:refCode', optionalAuth, (req: AuthedRequest, res) => {
    const refCode = String(req.params.refCode || '').trim().toUpperCase();
    if (!/^CP-(?:DEMO-)?\d{4}-\d{4,6}$/.test(refCode)) {
      res.status(400).json({ error: 'Enter a valid reference code (for example, CP-2026-1001).' });
      return;
    }
    const row = db
      .prepare(`${COMPLAINT_SELECT_SQL} WHERE UPPER(c.ref_code) = ?`)
      .get(refCode) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'No report found with that reference code.' });
      return;
    }
    const detail = hydrateComplaintDetail(db, row, { user: req.user ?? null });
    res.json({ complaint: detail });
  });

  // Safe image download with strict UUID regex, path confinement, and reference/auth gate.
  app.get('/api/uploads/:filename', optionalAuth, (req: AuthedRequest, res) => {
    const filename = String(req.params.filename || '');
    if (!isValidUuidFilename(filename)) {
      res.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }
    const imgRow = db
      .prepare(
        `SELECT ci.mime_type, ci.storage_filename, c.ref_code, c.reporter_id, c.assigned_officer_id, c.is_demo
         FROM complaint_images ci
         JOIN complaints c ON c.id = ci.complaint_id
         WHERE ci.storage_filename = ? AND ci.is_sample_asset = 0`,
      )
      .get(filename) as
      | {
          mime_type: string;
          storage_filename: string;
          ref_code: string;
          reporter_id: string | null;
          assigned_officer_id: string | null;
          is_demo: number;
        }
      | undefined;

    if (!imgRow) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }

    const user = req.user;
    const isAdmin = user?.role === 'admin';
    const isOwner = Boolean(user && imgRow.reporter_id && user.id === imgRow.reporter_id);
    const isOfficer = Boolean(
      user?.role === 'field_officer' && imgRow.assigned_officer_id === user.id,
    );
    const refQuery = typeof req.query.ref === 'string' ? req.query.ref.trim().toUpperCase() : '';
    const refMatches = refQuery === imgRow.ref_code.toUpperCase();

    if (!isAdmin && !isOwner && !isOfficer && !refMatches && imgRow.is_demo !== 1) {
      res.status(403).json({ error: 'Not authorized to view this image.' });
      return;
    }

    const resolvedPath = path.resolve(uploadsDir, path.basename(imgRow.storage_filename));
    if (!resolvedPath.startsWith(uploadsDir + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Image file missing.' });
      return;
    }

    res.setHeader('Content-Type', imgRow.mime_type);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(resolvedPath);
  });

  // ==================== AUTH ====================

  app.post('/api/auth/claim-admin', rateLimitAuth, (req, res) => {
    if (getAdminPasscode() !== null) {
      res.status(403).json({
        error: 'Administrator passcode is configured via environment variables. Sign in on the Administrator tab using that passcode.',
      });
      return;
    }
    const parsed = claimAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { fullName, email, password } = parsed.data;
    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    const passwordHash = hashPassword(password);

    db.exec('BEGIN IMMEDIATE');
    try {
      const existingAdmin = db
        .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'")
        .get() as { count: number };
      if (existingAdmin.count > 0) {
        db.exec('ROLLBACK');
        res.status(409).json({
          error: 'An administrator account has already been claimed. Sign in instead.',
        });
        return;
      }
      const existingEmail = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existingEmail) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      db.prepare(
        `INSERT INTO users (
          id, email, password_hash, full_name, role, preferred_language,
          default_share_exact_publicly, email_notifications, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'admin', 'en', 0, 1, 1, ?, ?)`,
      ).run(userId, email, passwordHash, fullName, now, now);

      logAudit(db, {
        actorId: userId,
        actorName: fullName,
        actorRole: 'admin',
        action: 'admin_claimed',
        entityType: 'user',
        entityId: userId,
        details: { email },
        ipHash: hashIp(req.ip),
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('claim-admin error:', err);
      res.status(500).json({ error: 'Unable to complete administrator setup.' });
      return;
    }

    const session = createSession(userId);
    const user = getUserById(userId)!;
    res.status(201).json({ token: session.token, expiresAt: session.expiresAt, user: mapUserPublic(user) });
  });

  app.post('/api/auth/register', rateLimitAuth, (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { fullName, email, password, phone, preferredLanguage } = parsed.data;
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    // Public registration strictly assigns the citizen role.
    db.prepare(
      `INSERT INTO users (
        id, email, password_hash, full_name, phone, role, preferred_language,
        default_share_exact_publicly, email_notifications, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'citizen', ?, 0, 1, 1, ?, ?)`,
    ).run(userId, email, hashPassword(password), fullName, phone || null, preferredLanguage, now, now);

    logAudit(db, {
      actorId: userId,
      actorName: fullName,
      actorRole: 'citizen',
      action: 'register',
      entityType: 'user',
      entityId: userId,
      details: { email },
      ipHash: hashIp(req.ip),
    });

    const session = createSession(userId);
    const user = getUserById(userId)!;
    res.status(201).json({ token: session.token, expiresAt: session.expiresAt, user: mapUserPublic(user) });
  });

  app.post('/api/auth/login', rateLimitAuth, (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { email, password } = parsed.data;
    const mode = typeof req.body?.mode === 'string' ? req.body.mode : 'standard';
    const configuredPasscode = getAdminPasscode();

    let user = db
      .prepare(
        `SELECT u.*, d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
         WHERE u.email = ?`,
      )
      .get(email) as DbUserRow | undefined;

    // Configured ADMIN_PASSCODE overrides admin credentials on server.
    const passcodeMatched = Boolean(
      configuredPasscode && timingSafeStringEqual(password, configuredPasscode),
    );

    if (mode === 'admin_passcode') {
      if (!configuredPasscode || !passcodeMatched) {
        res.status(401).json({ error: 'Invalid administrator credentials.' });
        return;
      }
      if (!user) {
        const now = new Date().toISOString();
        const userId = crypto.randomUUID();
        const fullName =
          typeof req.body?.fullName === 'string' && req.body.fullName.trim().length >= 2
            ? req.body.fullName.trim().slice(0, 100)
            : email.split('@')[0].slice(0, 60) || 'Administrator';
        db.prepare(
          `INSERT INTO users (
            id, email, password_hash, full_name, role, preferred_language,
            default_share_exact_publicly, email_notifications, is_active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'admin', 'en', 0, 1, 1, ?, ?)`,
        ).run(userId, email, hashPassword(password), fullName, now, now);
        user = getUserById(userId) ?? undefined;
      } else if (user.role !== 'admin') {
        res.status(403).json({ error: 'This email belongs to a non-administrator account.' });
        return;
      }
    } else {
      if (!user) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
      const passwordOk =
        verifyPassword(password, user.password_hash) ||
        (user.role === 'admin' && passcodeMatched);
      if (!passwordOk) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }
    }

    if (!user || user.is_active !== 1) {
      res.status(403).json({ error: 'This account is currently deactivated.' });
      return;
    }

    logAudit(db, {
      actorId: user.id,
      actorName: user.full_name,
      actorRole: user.role,
      action: 'login',
      entityType: 'user',
      entityId: user.id,
      ipHash: hashIp(req.ip),
    });

    const session = createSession(user.id);
    res.json({ token: session.token, expiresAt: session.expiresAt, user: mapUserPublic(user) });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.sessionTokenHash) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionTokenHash);
    }
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: mapUserPublic(req.user!) });
  });

  app.patch('/api/auth/profile', requireAuth, (req: AuthedRequest, res) => {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { fullName, phone, preferredLanguage, defaultShareExactPublicly, emailNotifications, zone } =
      parsed.data;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users
       SET full_name = ?, phone = ?, preferred_language = ?,
           default_share_exact_publicly = ?, email_notifications = ?,
           zone = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      fullName,
      phone || null,
      preferredLanguage,
      defaultShareExactPublicly ? 1 : 0,
      emailNotifications ? 1 : 0,
      zone || null,
      now,
      req.user!.id,
    );
    const updated = getUserById(req.user!.id)!;
    res.json({ user: mapUserPublic(updated) });
  });

  app.post('/api/auth/change-password', requireAuth, rateLimitAuth, (req: AuthedRequest, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { currentPassword, newPassword } = parsed.data;
    if (!verifyPassword(currentPassword, req.user!.password_hash)) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      now,
      req.user!.id,
    );
    // Invalidate other sessions for safety.
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
      req.user!.id,
      req.sessionTokenHash ?? '',
    );
    logAudit(db, {
      actorId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: req.user!.role,
      action: 'password_changed',
      entityType: 'user',
      entityId: req.user!.id,
      ipHash: hashIp(req.ip),
    });
    res.json({ ok: true });
  });

  // ==================== AI & DUPLICATE DETECTION ====================

  app.get('/api/ai/status', (_req, res) => {
    res.json({ configured: isAiConfigured() });
  });

  app.post(
    '/api/ai/analyze',
    requireAuth,
    rateLimitAi,
    wrapMulter(upload.single('image')),
    async (req: AuthedRequest, res) => {
      try {
        const body =
          typeof req.body?.payload === 'string' ? JSON.parse(req.body.payload) : req.body || {};
        const description = typeof body.description === 'string' ? body.description.trim() : '';
        const title = typeof body.title === 'string' ? body.title.trim() : '';
        const selectedCategory =
          typeof body.selectedCategory === 'string' ? body.selectedCategory.trim() : undefined;
        const locationContextRaw =
          typeof body.locationContext === 'string' ? body.locationContext : 'residential';
        const locationContext: LocationContext = (
          ['low_traffic', 'residential', 'commercial', 'main_arterial', 'school_hospital_zone'] as const
        ).includes(locationContextRaw as LocationContext)
          ? (locationContextRaw as LocationContext)
          : 'residential';
        const lat = Number(body.latitude);
        const lng = Number(body.longitude);

        if (description.length < 8 && !req.file) {
          res.status(400).json({
            error: 'Provide a description (at least 8 characters) or attach a photograph to analyze.',
          });
          return;
        }

        let imageBuffer: Buffer | null = null;
        let imageMimeType: 'image/jpeg' | 'image/png' | 'image/webp' | null = null;
        if (req.file) {
          const check = validateImageBuffer(req.file.buffer, req.file.mimetype);
          if (!check.ok) {
            res.status(400).json({ error: check.error });
            return;
          }
          imageBuffer = req.file.buffer;
          imageMimeType = check.value.mimeType;
        }

        const analysis = await analyzeCivicReport({
          title,
          description: description || 'Please inspect the uploaded photograph of a civic issue.',
          selectedCategory,
          locationContext,
          imageBuffer,
          imageMimeType,
        });

        const nearbyCount =
          Number.isFinite(lat) && Number.isFinite(lng)
            ? countNearbySameCategory(analysis.predictedCategory, lat, lng, 0)
            : 0;

        const priority = calculatePriority({
          category: analysis.predictedCategory,
          severity: analysis.suggestedSeverity,
          safetyRisk: analysis.publicSafetyRisk,
          locationContext,
          nearbySameCategoryCount: nearbyCount,
          duplicateCount: 0,
          hoursPending: 0,
        });

        res.json({ analysis: { ...analysis, priority } });
      } catch (err) {
        if (err instanceof AiServiceError) {
          res.status(err.statusCode).json({ error: err.message, code: err.code });
          return;
        }
        if (err instanceof SyntaxError) {
          res.status(400).json({ error: 'Malformed request payload.' });
          return;
        }
        console.error('AI analyze error:', err);
        res.status(502).json({ error: 'AI analysis failed. You can retry or complete the form manually.' });
      }
    },
  );

  app.post(
    '/api/ai/check-duplicates',
    requireAuth,
    rateLimitAi,
    wrapMulter(upload.single('image')),
    async (req: AuthedRequest, res) => {
      try {
        const body =
          typeof req.body?.payload === 'string' ? JSON.parse(req.body.payload) : req.body || {};
        const title = typeof body.title === 'string' ? body.title.trim() : '';
        const description = typeof body.description === 'string' ? body.description.trim() : '';
        const category = typeof body.category === 'string' ? body.category : '';
        const lat = Number(body.latitude);
        const lng = Number(body.longitude);
        const includeDemo = body.includeDemo === true;
        const proximityOnly = body.proximityOnly === true;

        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          res.status(400).json({ error: 'Valid latitude and longitude are required.' });
          return;
        }

        const candidates = db
          .prepare(
            `SELECT c.id, c.ref_code, c.title, c.description, c.category, c.status,
                    c.created_at, c.embedding_json, c.is_demo,
                    l.latitude, l.longitude, l.ward_zone
             FROM complaints c
             JOIN locations l ON l.id = c.location_id
             WHERE c.status NOT IN ('rejected', 'duplicate_merged', 'verified_closed')
               ${includeDemo ? '' : 'AND c.is_demo = 0'}
             ORDER BY c.created_at DESC
             LIMIT 120`,
          )
          .all() as Array<{
            id: string;
            ref_code: string;
            title: string;
            description: string;
            category: IssueCategory;
            status: ComplaintStatus;
            created_at: string;
            embedding_json: string | null;
            is_demo: number;
            latitude: number;
            longitude: number;
            ward_zone: string;
          }>;

        const withinRange = candidates
          .map((c) => ({ ...c, distanceMeters: haversineMeters(lat, lng, c.latitude, c.longitude) }))
          .filter((c) => c.distanceMeters <= 800)
          .sort((a, b) => a.distanceMeters - b.distanceMeters)
          .slice(0, 12);

        if (withinRange.length === 0) {
          res.json({ matches: [], method: proximityOnly ? 'proximity_lexical' : 'embedding_geo', evaluatedCount: 0 });
          return;
        }

        const queryText = `${title}. ${description}`.trim();
        let queryEmbedding: number[] | null = null;
        let aiWarning: string | null = null;

        if (!proximityOnly) {
          let imageBuffer: Buffer | null = null;
          let imageMimeType: 'image/jpeg' | 'image/png' | 'image/webp' | null = null;
          if (req.file) {
            const check = validateImageBuffer(req.file.buffer, req.file.mimetype);
            if (!check.ok) {
              res.status(400).json({ error: check.error });
              return;
            }
            imageBuffer = req.file.buffer;
            imageMimeType = check.value.mimeType;
          }
          if (queryText.length > 0 || imageBuffer) {
            try {
              queryEmbedding = await embedCivicReport({
                text: queryText || category,
                imageBuffer,
                imageMimeType,
              });
            } catch (err) {
              if (err instanceof AiServiceError) {
                aiWarning = err.message;
              } else {
                aiWarning = 'Semantic embedding check unavailable; showing distance and keyword matches only.';
              }
            }
          }
        }

        const updateEmb = db.prepare('UPDATE complaints SET embedding_json = ? WHERE id = ?');
        const matches: DuplicateMatch[] = [];

        for (const cand of withinRange) {
          let semanticSimilarity: number | null = null;
          if (queryEmbedding) {
            let candEmb: number[] | null = null;
            if (cand.embedding_json) {
              try {
                const parsed = JSON.parse(cand.embedding_json);
                if (Array.isArray(parsed) && parsed.length === queryEmbedding.length) {
                  candEmb = parsed as number[];
                }
              } catch {
                candEmb = null;
              }
            }
            if (!candEmb) {
              try {
                candEmb = await embedCivicReport({
                  text: `${cand.title}. ${cand.description}`,
                });
                updateEmb.run(JSON.stringify(candEmb), cand.id);
              } catch {
                candEmb = null;
              }
            }
            if (candEmb) {
              semanticSimilarity = Math.round(cosineSimilarity(queryEmbedding, candEmb) * 1000) / 1000;
            }
          }

          const lexicalSimilarity =
            Math.round(jaccardSimilarity(queryText, `${cand.title} ${cand.description}`) * 1000) / 1000;
          const sameCategory = cand.category === category;
          const scored = computeDuplicateScore({
            distanceMeters: cand.distanceMeters,
            sameCategory,
            semanticSimilarity,
            lexicalSimilarity,
          });

          if (scored.isCandidate) {
            matches.push({
              complaintId: cand.id,
              refCode: cand.ref_code,
              title: cand.title,
              category: cand.category,
              status: cand.status,
              wardZone: cand.ward_zone,
              createdAt: cand.created_at,
              distanceMeters: cand.distanceMeters,
              semanticSimilarity,
              lexicalSimilarity,
              sameCategory,
              combinedScore: scored.combinedScore,
              method: scored.method,
              isDemo: cand.is_demo === 1,
            });
          }
        }

        matches.sort((a, b) => b.combinedScore - a.combinedScore);
        res.json({
          matches: matches.slice(0, 5),
          method: queryEmbedding ? 'embedding_geo' : 'proximity_lexical',
          evaluatedCount: withinRange.length,
          aiWarning,
        });
      } catch (err) {
        if (err instanceof SyntaxError) {
          res.status(400).json({ error: 'Malformed request payload.' });
          return;
        }
        console.error('Duplicate check error:', err);
        res.status(500).json({ error: 'Unable to check for nearby duplicate reports.' });
      }
    },
  );

  // ==================== COMPLAINTS ====================

  app.get('/api/complaints', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const priority = typeof req.query.priority === 'string' ? req.query.priority : '';
    const departmentId = typeof req.query.departmentId === 'string' ? req.query.departmentId : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'newest';
    const scope = parseScope(req.query.scope, user.role === 'admin' ? 'live' : 'live');

    const clauses: string[] = ['1 = 1'];
    const params: Array<string | number> = [];

    if (user.role === 'citizen') {
      clauses.push('c.reporter_id = ?');
      params.push(user.id);
      clauses.push('c.is_demo = 0');
    } else if (user.role === 'field_officer') {
      clauses.push('(c.assigned_officer_id = ? OR (c.assigned_officer_id IS NULL AND c.department_id = ? AND c.status = ?))');
      params.push(user.id, user.department_id ?? '__none__', 'assigned');
      if (scope === 'live') clauses.push('c.is_demo = 0');
      else if (scope === 'demo') clauses.push('c.is_demo = 1');
    } else {
      // Admin
      if (scope === 'live') clauses.push('c.is_demo = 0');
      else if (scope === 'demo') clauses.push('c.is_demo = 1');
    }

    if ((COMPLAINT_STATUSES as readonly string[]).includes(status)) {
      clauses.push('c.status = ?');
      params.push(status);
    }
    if ((ISSUE_CATEGORIES as readonly string[]).includes(category)) {
      clauses.push('c.category = ?');
      params.push(category);
    }
    if ((PRIORITY_BANDS as readonly string[]).includes(priority)) {
      clauses.push('c.priority_band = ?');
      params.push(priority);
    }
    if (departmentId && user.role === 'admin') {
      clauses.push('c.department_id = ?');
      params.push(departmentId);
    }
    if (search) {
      clauses.push('(LOWER(c.ref_code) LIKE ? OR LOWER(c.title) LIKE ? OR LOWER(l.ward_zone) LIKE ? OR LOWER(l.address) LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    let orderBy = 'c.created_at DESC';
    if (sort === 'priority') orderBy = 'c.priority_score DESC, c.created_at ASC';
    else if (sort === 'oldest') orderBy = 'c.created_at ASC';
    else if (sort === 'updated') orderBy = 'c.updated_at DESC';

    const rows = db
      .prepare(`${COMPLAINT_SELECT_SQL} WHERE ${clauses.join(' AND ')} ORDER BY ${orderBy} LIMIT 300`)
      .all(...params) as Array<Record<string, unknown>>;

    res.json({
      complaints: rows.map((row) => mapComplaintSummary(row, { user })),
    });
  });

  app.post(
    '/api/complaints',
    requireAuth,
    rateLimitSubmit,
    wrapMulter(upload.array('images', MAX_IMAGES_PER_UPLOAD)),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      let rawBody: unknown = req.body;
      if (typeof req.body?.payload === 'string') {
        try {
          rawBody = JSON.parse(req.body.payload);
        } catch {
          res.status(400).json({ error: 'Malformed complaint JSON payload.' });
          return;
        }
      }

      const parsed = createComplaintSchema.safeParse(rawBody);
      if (!parsed.success) {
        res.status(400).json({ error: zodErrorMessage(parsed.error) });
        return;
      }
      const data = parsed.data;
      const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];

      const validatedFiles: Array<{
        file: Express.Multer.File;
        meta: ReturnType<typeof validateImageBuffer> & { ok: true };
      }> = [];
      for (const file of files) {
        const check = validateImageBuffer(file.buffer, file.mimetype);
        if (!check.ok) {
          res.status(400).json({ error: `${sanitizeDisplayFilename(file.originalname)}: ${check.error}` });
          return;
        }
        validatedFiles.push({ file, meta: check });
      }

      const now = new Date().toISOString();
      const locationId = crypto.randomUUID();
      const complaintId = crypto.randomUUID();
      const refCode = generateRefCode(db, false);
      const recurrenceCount = countNearbySameCategory(data.category, data.latitude, data.longitude, 0);
      const defaultDeptId = findDefaultDepartmentForCategory(db, data.category);
      const aiManuallyCorrected = Boolean(
        data.aiPredictedCategory && data.aiPredictedCategory !== data.category,
      );

      const priority = calculatePriority({
        category: data.category,
        severity: data.severity,
        safetyRisk: data.publicSafetyRisk,
        locationContext: data.locationContext,
        nearbySameCategoryCount: recurrenceCount,
        duplicateCount: 0,
        hoursPending: 0,
      });

      const savedPaths: string[] = [];
      db.exec('BEGIN');
      try {
        db.prepare(
          `INSERT INTO locations (
            id, latitude, longitude, approx_latitude, approx_longitude,
            address, landmark, ward_zone, location_context, share_exact_publicly, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          locationId,
          data.latitude,
          data.longitude,
          roundCoordinateForPrivacy(data.latitude),
          roundCoordinateForPrivacy(data.longitude),
          data.address,
          data.landmark || null,
          data.wardZone,
          data.locationContext,
          data.shareExactPublicly ? 1 : 0,
          now,
        );

        db.prepare(
          `INSERT INTO complaints (
            id, ref_code, reporter_id, location_id, department_id,
            title, description, original_language, original_description, category,
            ai_predicted_category, ai_confidence, ai_summary, ai_visual_evidence,
            ai_missing_info_json, ai_manually_corrected, ai_model_used,
            severity, ai_suggested_severity, public_safety_risk,
            priority_score, priority_band, priority_breakdown_json, priority_verified_by_admin,
            status, recurrence_count, duplicate_count, is_demo, created_at, updated_at
          ) VALUES (
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, 0,
            'submitted', ?, 0, 0, ?, ?
          )`,
        ).run(
          complaintId,
          refCode,
          user.id,
          locationId,
          defaultDeptId,
          data.title,
          data.description,
          data.originalLanguage,
          data.originalDescription || null,
          data.category,
          data.aiPredictedCategory ?? null,
          data.aiConfidence ?? null,
          data.aiSummary ?? null,
          data.aiVisualEvidence ?? null,
          JSON.stringify(data.aiMissingInfo ?? []),
          aiManuallyCorrected ? 1 : 0,
          data.aiModelUsed ?? null,
          data.severity,
          data.aiSuggestedSeverity ?? null,
          data.publicSafetyRisk,
          priority.score,
          priority.band,
          JSON.stringify(priority),
          recurrenceCount,
          now,
          now,
        );

        for (const { file, meta } of validatedFiles) {
          const saved = saveValidatedImage(uploadsDir, file.buffer, meta.value);
          savedPaths.push(saved.resolvedPath);
          db.prepare(
            `INSERT INTO complaint_images (
              id, complaint_id, uploaded_by, role_type, storage_filename,
              original_name, mime_type, size_bytes, is_sample_asset, created_at
            ) VALUES (?, ?, ?, 'initial', ?, ?, ?, ?, 0, ?)`,
          ).run(
            crypto.randomUUID(),
            complaintId,
            user.id,
            saved.storageFilename,
            sanitizeDisplayFilename(file.originalname),
            meta.value.mimeType,
            meta.value.sizeBytes,
            now,
          );
        }

        db.prepare(
          `INSERT INTO status_history (
            id, complaint_id, from_status, to_status, changed_by,
            changed_by_name, changed_by_role, note, is_internal, created_at
          ) VALUES (?, ?, NULL, 'submitted', ?, ?, ?, ?, 0, ?)`,
        ).run(
          crypto.randomUUID(),
          complaintId,
          user.id,
          user.full_name,
          user.role,
          'Report submitted and queued for administrative triage.',
          now,
        );

        if (data.flaggedDuplicates && data.flaggedDuplicates.length > 0) {
          const insertDup = db.prepare(
            `INSERT OR IGNORE INTO duplicate_relationships (
              id, primary_complaint_id, duplicate_complaint_id, similarity_score,
              distance_meters, detection_method, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'flagged', ?)`,
          );
          for (const dup of data.flaggedDuplicates) {
            const existsPrimary = db
              .prepare('SELECT id FROM complaints WHERE id = ? AND is_demo = 0')
              .get(dup.complaintId);
            if (existsPrimary) {
              insertDup.run(
                crypto.randomUUID(),
                dup.complaintId,
                complaintId,
                dup.similarityScore,
                Math.round(dup.distanceMeters),
                dup.method,
                now,
              );
            }
          }
        }

        createNotification(db, {
          userId: user.id,
          complaintId,
          title: `Report ${refCode} received`,
          message: `Your report "${data.title}" has been logged for triage review.`,
          type: 'info',
        });

        notifyAdmins(
          complaintId,
          `New report ${refCode}`,
          `${data.title} (${data.wardZone}) — suggested score ${priority.score}/100.`,
          data.flaggedDuplicates && data.flaggedDuplicates.length > 0 ? 'duplicate' : 'info',
        );

        logAudit(db, {
          actorId: user.id,
          actorName: user.full_name,
          actorRole: user.role,
          action: 'complaint_created',
          entityType: 'complaint',
          entityId: complaintId,
          details: { refCode, category: data.category, priorityScore: priority.score, imageCount: validatedFiles.length },
          ipHash: hashIp(req.ip),
        });

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        for (const p of savedPaths) {
          try {
            fs.unlinkSync(p);
          } catch {
            // ignore cleanup error
          }
        }
        console.error('Create complaint error:', err);
        res.status(500).json({ error: 'Unable to save complaint. Please try again.' });
        return;
      }

      const row = db
        .prepare(`${COMPLAINT_SELECT_SQL} WHERE c.id = ?`)
        .get(complaintId) as Record<string, unknown>;
      res.status(201).json({ complaint: hydrateComplaintDetail(db, row, { user }) });
    },
  );

  app.get('/api/complaints/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const id = String(req.params.id);
    const row = db
      .prepare(`${COMPLAINT_SELECT_SQL} WHERE c.id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    const isAdmin = user.role === 'admin';
    const isOwner = row.reporter_id && String(row.reporter_id) === user.id;
    const isOfficer =
      user.role === 'field_officer' &&
      ((row.assigned_officer_id && String(row.assigned_officer_id) === user.id) ||
        (!row.assigned_officer_id && row.department_id && String(row.department_id) === user.department_id));

    if (!isAdmin && !isOwner && !isOfficer) {
      res.status(403).json({ error: 'You are not authorized to view this complaint.' });
      return;
    }

    res.json({ complaint: hydrateComplaintDetail(db, row, { user }) });
  });

  app.patch('/api/complaints/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM complaints WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    const isAdmin = user.role === 'admin';
    const isOwner = existing.reporter_id && String(existing.reporter_id) === user.id;
    if (!isAdmin && !(isOwner && String(existing.status) === 'submitted')) {
      res.status(403).json({
        error: 'Only newly submitted reports can be edited by the reporter.',
      });
      return;
    }

    const parsed = updateComplaintSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const nextTitle = parsed.data.title ?? String(existing.title);
    const nextDesc = parsed.data.description ?? String(existing.description);
    const nextCat = parsed.data.category ?? (String(existing.category) as IssueCategory);
    const now = new Date().toISOString();

    db.prepare(
      'UPDATE complaints SET title = ?, description = ?, category = ?, updated_at = ? WHERE id = ?',
    ).run(nextTitle, nextDesc, nextCat, now, id);

    logAudit(db, {
      actorId: user.id,
      actorName: user.full_name,
      actorRole: user.role,
      action: 'complaint_updated',
      entityType: 'complaint',
      entityId: id,
      details: { titleChanged: nextTitle !== existing.title, category: nextCat },
      ipHash: hashIp(req.ip),
    });

    const row = db
      .prepare(`${COMPLAINT_SELECT_SQL} WHERE c.id = ?`)
      .get(id) as Record<string, unknown>;
    res.json({ complaint: hydrateComplaintDetail(db, row, { user }) });
  });

  app.post(
    '/api/complaints/:id/images',
    requireAuth,
    wrapMulter(upload.array('images', MAX_IMAGES_PER_UPLOAD)),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      const id = String(req.params.id);
      const existing = db
        .prepare('SELECT id, ref_code, reporter_id, assigned_officer_id FROM complaints WHERE id = ?')
        .get(id) as
        | { id: string; ref_code: string; reporter_id: string | null; assigned_officer_id: string | null }
        | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Complaint not found.' });
        return;
      }

      const isAdmin = user.role === 'admin';
      const isOwner = existing.reporter_id === user.id;
      const isOfficer = user.role === 'field_officer' && existing.assigned_officer_id === user.id;
      if (!isAdmin && !isOwner && !isOfficer) {
        res.status(403).json({ error: 'Not authorized to upload images to this complaint.' });
        return;
      }

      const metaParsed = imageUploadMetaSchema.safeParse(req.body || {});
      if (!metaParsed.success) {
        res.status(400).json({ error: zodErrorMessage(metaParsed.error) });
        return;
      }
      if (user.role === 'citizen' && metaParsed.data.roleType !== 'initial') {
        res.status(403).json({ error: 'Only staff can upload progress or resolution evidence.' });
        return;
      }

      const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];
      if (files.length === 0) {
        res.status(400).json({ error: 'Select at least one JPEG, PNG, or WebP image.' });
        return;
      }

      const validated = files.map((file) => ({
        file,
        check: validateImageBuffer(file.buffer, file.mimetype),
      }));
      for (const item of validated) {
        if (!item.check.ok) {
          res.status(400).json({ error: `${sanitizeDisplayFilename(item.file.originalname)}: ${item.check.error}` });
          return;
        }
      }

      const now = new Date().toISOString();
      const savedPaths: string[] = [];
      db.exec('BEGIN');
      try {
        for (const item of validated) {
          if (!item.check.ok) continue;
          const saved = saveValidatedImage(uploadsDir, item.file.buffer, item.check.value);
          savedPaths.push(saved.resolvedPath);
          db.prepare(
            `INSERT INTO complaint_images (
              id, complaint_id, uploaded_by, role_type, storage_filename,
              original_name, mime_type, size_bytes, caption, is_sample_asset, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          ).run(
            crypto.randomUUID(),
            id,
            user.id,
            metaParsed.data.roleType,
            saved.storageFilename,
            sanitizeDisplayFilename(item.file.originalname),
            item.check.value.mimeType,
            item.check.value.sizeBytes,
            metaParsed.data.caption || null,
            now,
          );
        }
        db.prepare('UPDATE complaints SET updated_at = ? WHERE id = ?').run(now, id);
        logAudit(db, {
          actorId: user.id,
          actorName: user.full_name,
          actorRole: user.role,
          action: 'images_uploaded',
          entityType: 'complaint',
          entityId: id,
          details: { count: validated.length, roleType: metaParsed.data.roleType },
          ipHash: hashIp(req.ip),
        });
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        for (const p of savedPaths) {
          try {
            fs.unlinkSync(p);
          } catch {
            // ignore
          }
        }
        console.error('Image upload error:', err);
        res.status(500).json({ error: 'Unable to save uploaded image.' });
        return;
      }

      const row = db
        .prepare(`${COMPLAINT_SELECT_SQL} WHERE c.id = ?`)
        .get(id) as Record<string, unknown>;
      res.status(201).json({ complaint: hydrateComplaintDetail(db, row, { user }) });
    },
  );

  app.post('/api/complaints/:id/verify-triage', requireRole('admin'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const id = String(req.params.id);
    const existing = db
      .prepare(
        `SELECT c.*, l.location_context
         FROM complaints c JOIN locations l ON l.id = c.location_id
         WHERE c.id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const parsed = verifyTriageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { category, severity, publicSafetyRisk, locationContext, note } = parsed.data;
    const nextLocContext = (locationContext ?? String(existing.location_context)) as LocationContext;
    const hoursPending = Math.max(0, (Date.now() - Date.parse(String(existing.created_at))) / 3600000);
    const priority = calculatePriority({
      category,
      severity,
      safetyRisk: publicSafetyRisk,
      locationContext: nextLocContext,
      nearbySameCategoryCount: Number(existing.recurrence_count ?? 0),
      duplicateCount: Number(existing.duplicate_count ?? 0),
      hoursPending,
    });
    const now = new Date().toISOString();
    const aiCorrected =
      existing.ai_predicted_category && String(existing.ai_predicted_category) !== category ? 1 : 0;
    const ackAt = existing.acknowledged_at ? String(existing.acknowledged_at) : now;
    const currentStatus = String(existing.status) as ComplaintStatus;
    const nextStatus: ComplaintStatus = currentStatus === 'submitted' ? 'under_review' : currentStatus;

    db.exec('BEGIN');
    try {
      if (locationContext) {
        db.prepare('UPDATE locations SET location_context = ? WHERE id = ?').run(
          nextLocContext,
          String(existing.location_id),
        );
      }
      db.prepare(
        `UPDATE complaints
         SET category = ?, severity = ?, public_safety_risk = ?,
             priority_score = ?, priority_band = ?, priority_breakdown_json = ?,
             priority_verified_by_admin = 1, ai_manually_corrected = ?,
             status = ?, acknowledged_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        category,
        severity,
        publicSafetyRisk,
        priority.score,
        priority.band,
        JSON.stringify(priority),
        aiCorrected,
        nextStatus,
        ackAt,
        now,
        id,
      );

      db.prepare(
        `INSERT INTO status_history (
          id, complaint_id, from_status, to_status, changed_by,
          changed_by_name, changed_by_role, note, is_internal, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'admin', ?, 0, ?)`,
      ).run(
        crypto.randomUUID(),
        id,
        currentStatus,
        nextStatus,
        user.id,
        user.full_name,
        note?.trim() || `Triage verified: ${severity} severity, ${priority.score}/100 priority score.`,
        now,
      );

      logAudit(db, {
        actorId: user.id,
        actorName: user.full_name,
        actorRole: 'admin',
        action: 'triage_verified',
        entityType: 'complaint',
        entityId: id,
        details: { category, severity, publicSafetyRisk, priorityScore: priority.score },
        ipHash: hashIp(req.ip),
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('verify-triage error:', err);
      res.status(500).json({ error: 'Unable to update triage verification.' });
      return;
    }

    const row = db
      .prepare(`${COMPLAINT_SELECT_SQL} WHERE c.id = ?`)
      .get(id) as Record<string, unknown>;
    res.json({ complaint: hydrateComplaintDetail(db, row, { user }) });
  });

  app.post('/api/complaints/:id/assign', requireRole('admin'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM complaints WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    const parsed = assignComplaintSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { departmentId, officerId, notes } = parsed.data;
    const dept = db
      .prepare('SELECT id, name FROM departments WHERE id = ? AND is_active = 1')
      .get(departmentId) as { id: string; name: string } | undefined;
    if (!dept) {
      res.status(400).json({ error: 'Selected department was not found.' });
      return;
    }

    let officer: { id: string; full_name: string } | undefined;
    if (officerId) {
      officer = db
        .prepare("SELECT id, full_name FROM users WHERE id = ? AND role IN ('field_officer', 'admin') AND is_active = 1")
        .get(officerId) as { id: string; full_name: string } | undefined;
      if (!officer) {
        res.status(400).json({ error: 'Selected field officer was not found.' });
        return;
      }
    }

    const now = new Date().toISOString();
    const currentStatus = String(existing.status) as ComplaintStatus;
    const nextStatus: ComplaintStatus =
      currentStatus === 'submitted' || currentStatus === 'under_review' || currentStatus === 'assigned'
        ? 'assigned'
        : currentStatus;
    const ackAt = existing.acknowledged_at ? String(existing.acknowledged_at) : now;
    const refCode = String(existing.ref_code);

    db.exec('BEGIN');
    try {
      db.prepare('UPDATE assignments SET is_active = 0 WHERE complaint_id = ?').run(id);
      db.prepare(
        `INSERT INTO assignments (
          id, complaint_id, department_id, officer_id, assigned_by, notes, is_active, assigned_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
      ).run(crypto.randomUUID(), id, dept.id, officer?.id ?? null, user.id, notes || null, now);

      db.prepare(
        `UPDATE complaints
         SET department_id = ?, assigned_officer_id = ?, status = ?,
             acknowledged_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(dept.id, officer?.id ?? null, nextStatus, ackAt, now, id);

      db.prepare(
        `INSERT INTO status_history (
          id, complaint_id, from_status, to_status, changed_by,
          changed_by_name, changed_by_role, note, is_internal, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'admin', ?, 0, ?)`,
      ).run(
        crypto.randomUUID(),
        id,
        currentStatus,
        nextStatus,
        user.id,
        user.full_name,
        officer
          ? `Assigned to ${dept.name} (${officer.full_name}).`
          : `Assigned to ${dept.name}.`,
        now,
      );

      if (notes) {
        db.prepare(
          `INSERT INTO status_history (
            id, complaint_id, from_status, to_status, changed_by,
            changed_by_name, changed_by_role, note, is_internal, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'admin', ?, 1, ?)`,
        ).run(
          crypto.randomUUID(),
          id,
          nextStatus,
          nextStatus,
          user.id,
          user.full_name,
          `Dispatch note: ${notes}`,
          now,
        );
      }

      if (existing.reporter_id) {
        createNotification(db, {
          userId: String(existing.reporter_id),
          complaintId: id,
          title: `${refCode} assigned`,
          message: `Your report has been assigned to ${dept.name}.`,
          type: 'assignment',
        });
      }
      if (officer) {
        createNotification(db, {
          userId: officer.id,
          complaintId: id,
          title: `New assignment: ${refCode}`,
          message: `Assigned "${String(existing.title)}" under ${dept.name}.`,
          type: 'assignment',
        });
      }

      logAudit(db, {
        actorId: user.id,
        actorName: user.full_name,
        actorRole: 'admin',
        action: 'complaint_assigned',
        entityType: 'complaint',
        entityId: id,
        details: { departmentId: dept.id, departmentName: dept.name, officerId: officer?.id ?? null },
        ipHash: hashIp(req.ip),
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Assign error:', err);
      res.status(500).json({ error: 'Unable to assign complaint.' });
      return;
    }

    const row = db
      .prepare(`${COMPLAINT_SELECT_SQL} WHERE c.id = ?`)
      .get(id) as Record<string, unknown>;
    res.json({ complaint: hydrateComplaintDetail(db, row, { user }) });
  });

  app.patch('/api/complaints/:id/status', requireRole('admin', 'field_officer'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM complaints WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }

    const parsed = statusUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { status: nextStatus, note, isInternal } = parsed.data;
    const currentStatus = String(existing.status) as ComplaintStatus;

    if (user.role === 'field_officer') {
      const assignedToMe = existing.assigned_officer_id && String(existing.assigned_officer_id) === user.id;
      const inMyDeptUnclaimed =
        !existing.assigned_officer_id &&
        existing.department_id &&
        String(existing.department_id) === user.department_id;
      if (!assignedToMe && !inMyDeptUnclaimed) {
        res.status(403).json({ error: 'You can only update complaints assigned to you or your team queue.' });
        return;
      }
      // Field officers cannot self-verify closure, reject, or merge duplicates.
      const officerAllowed: ComplaintStatus[] = ['in_progress', 'pending_verification'];
      if (!officerAllowed.includes(nextStatus) && nextStatus !== currentStatus) {
        res.status(403).json({
          error: 'Field officers can move work to In Progress or Pending Verification. Final closure requires administrator verification.',
        });
        return;
      }
    }

    if (nextStatus !== currentStatus) {
      const allowed = ALLOWED_STATUS_TRANSITIONS[currentStatus] ?? [];
      if (!allowed.includes(nextStatus)) {
        res.status(400).json({
          error: `Cannot move a report directly from ${STATUS_LABELS[currentStatus]} to ${STATUS_LABELS[nextStatus]}.`,
        });
        return;
      }
    } else if (!note) {
      res.status(400).json({ error: 'Provide a status change or a progress note.' });
      return;
    }

    const now = new Date().toISOString();
    const ackAt = existing.acknowledged_at ? String(existing.acknowledged_at) : now;
    const resolvedAt =
      nextStatus === 'resolved' || nextStatus === 'verified_closed'
        ? (existing.resolved_at ? String(existing.resolved_at) : now)
        : nextStatus === 'in_progress'
          ? null
          : (existing.resolved_at ? String(existing.resolved_at) : null);
    const verifiedAt =
      nextStatus === 'verified_closed'
        ? now
        : nextStatus === 'in_progress'
          ? null
          : (existing.verified_closed_at ? String(existing.verified_closed_at) : null);
    const refCode = String(existing.ref_code);
    const shouldClaimOfficer =
      user.role === 'field_officer' && !existing.assigned_officer_id && nextStatus === 'in_progress';

    db.exec('BEGIN');
    try {
      db.prepare(
        `UPDATE complaints
         SET status = ?, acknowledged_at = ?, resolved_at = ?, verified_closed_at = ?,
             assigned_officer_id = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        nextStatus,
        ackAt,
        resolvedAt,
        verifiedAt,
        shouldClaimOfficer ? user.id : (existing.assigned_officer_id ? String(existing.assigned_officer_id) : null),
        now,
        id,
      );

      if (nextStatus === 'resolved' || nextStatus === 'verified_closed') {
        db.prepare(
          'UPDATE assignments SET completed_at = ? WHERE complaint_id = ? AND is_active = 1',
        ).run(now, id);
      }

      db.prepare(
        `INSERT INTO status_history (
          id, complaint_id, from_status, to_status, changed_by,
          changed_by_name, changed_by_role, note, is_internal, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        crypto.randomUUID(),
        id,
        currentStatus,
        nextStatus,
        user.id,
        user.full_name,
        user.role,
        note || `Status updated to ${STATUS_LABELS[nextStatus]}.`,
        isInternal ? 1 : 0,
        now,
      );

      if (!isInternal && existing.reporter_id && nextStatus !== currentStatus) {
        createNotification(db, {
          userId: String(existing.reporter_id),
          complaintId: id,
          title: `${refCode} is now ${STATUS_LABELS[nextStatus]}`,
          message:
            nextStatus === 'resolved'
              ? `Work on "${String(existing.title)}" was marked resolved. Please verify the outcome and share feedback.`
              : note || `Status updated to ${STATUS_LABELS[nextStatus]}.`,
          type: nextStatus === 'resolved' || nextStatus === 'verified_closed' ? 'resolution' : 'status',
        });
      }

      if (nextStatus === 'pending_verification') {
        notifyAdmins(
          id,
          `${refCode} awaiting verification`,
          `${user.full_name} marked "${String(existing.title)}" complete for administrative review.`,
          'status',
        );
      }

      logAudit(db, {
        actorId: user.id,
        actorName: user.full_name,
        actorRole: user.role,
        action: 'status_changed',
        entityType: 'complaint',
        entityId: id,
        details: { fromStatus: currentStatus, toStatus: nextStatus, isInternal },
        ipHash: hashIp(req.ip),
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Status update error:', err);
      res.status(500).json({ error: 'Unable to update complaint status.' });
      return;
    }

    const row = db
      .prepare(`${COMPLAINT_SELECT_SQL} WHERE c.id = ?`)
      .get(id) as Record<string, unknown>;
    res.json({ complaint: hydrateComplaintDetail(db, row, { user }) });
  });

  app.post('/api/complaints/:id/feedback', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const id = String(req.params.id);
    const existing = db
      .prepare('SELECT * FROM complaints WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    if (String(existing.reporter_id) !== user.id) {
      res.status(403).json({ error: 'Only the citizen who submitted this report can submit feedback.' });
      return;
    }
    const currentStatus = String(existing.status) as ComplaintStatus;
    if (currentStatus !== 'resolved' && currentStatus !== 'verified_closed') {
      res.status(400).json({ error: 'Feedback is available once a report is marked resolved.' });
      return;
    }
    const existingFb = db.prepare('SELECT id FROM feedback WHERE complaint_id = ?').get(id);
    if (existingFb) {
      res.status(409).json({ error: 'Feedback has already been submitted for this report.' });
      return;
    }

    const parsed = feedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { rating, outcomeVerified, comment, requestReopen } = parsed.data;
    const now = new Date().toISOString();
    const refCode = String(existing.ref_code);

    db.exec('BEGIN');
    try {
      if (requestReopen && !outcomeVerified) {
        db.prepare(
          "UPDATE complaints SET status = 'in_progress', resolved_at = NULL, verified_closed_at = NULL, updated_at = ? WHERE id = ?",
        ).run(now, id);
        db.prepare(
          `INSERT INTO status_history (
            id, complaint_id, from_status, to_status, changed_by,
            changed_by_name, changed_by_role, note, is_internal, created_at
          ) VALUES (?, ?, ?, 'in_progress', ?, ?, 'citizen', ?, 0, ?)`,
        ).run(
          crypto.randomUUID(),
          id,
          currentStatus,
          user.id,
          user.full_name,
          comment?.trim() || 'Reporter indicated the issue is not yet resolved and requested follow-up.',
          now,
        );
        notifyAdmins(
          id,
          `${refCode} reopened by reporter`,
          comment?.trim() || 'Reporter could not confirm resolution.',
          'feedback',
        );
      } else {
        db.prepare(
          `INSERT INTO feedback (id, complaint_id, user_id, rating, outcome_verified, comment, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(crypto.randomUUID(), id, user.id, rating, outcomeVerified ? 1 : 0, comment || null, now);

        if (outcomeVerified && currentStatus === 'resolved') {
          db.prepare(
            "UPDATE complaints SET status = 'verified_closed', verified_closed_at = ?, updated_at = ? WHERE id = ?",
          ).run(now, now, id);
          db.prepare(
            `INSERT INTO status_history (
              id, complaint_id, from_status, to_status, changed_by,
              changed_by_name, changed_by_role, note, is_internal, created_at
            ) VALUES (?, ?, 'resolved', 'verified_closed', ?, ?, 'citizen', ?, 0, ?)`,
          ).run(
            crypto.randomUUID(),
            id,
            user.id,
            user.full_name,
            `Outcome verified by reporter (${rating}/5 rating).`,
            now,
          );
        }
        notifyAdmins(
          id,
          `Feedback received on ${refCode}`,
          `Rating: ${rating}/5 — ${outcomeVerified ? 'outcome verified' : 'needs follow-up'}.`,
          'feedback',
        );
      }

      logAudit(db, {
        actorId: user.id,
        actorName: user.full_name,
        actorRole: user.role,
        action: requestReopen && !outcomeVerified ? 'complaint_reopened' : 'feedback_submitted',
        entityType: 'complaint',
        entityId: id,
        details: { rating, outcomeVerified },
        ipHash: hashIp(req.ip),
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Feedback error:', err);
      res.status(500).json({ error: 'Unable to record feedback.' });
      return;
    }

    const row = db
      .prepare(`${COMPLAINT_SELECT_SQL} WHERE c.id = ?`)
      .get(id) as Record<string, unknown>;
    res.status(201).json({ complaint: hydrateComplaintDetail(db, row, { user }) });
  });

  // ==================== DUPLICATES (ADMIN) ====================

  app.get('/api/duplicates', requireRole('admin'), (req, res) => {
    const scope = parseScope(req.query.scope, 'all');
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'flagged';
    const clauses: string[] = [];
    const params: string[] = [];
    if (statusFilter === 'flagged' || statusFilter === 'confirmed_merged' || statusFilter === 'dismissed') {
      clauses.push('dr.status = ?');
      params.push(statusFilter);
    }
    if (scope === 'live') clauses.push('cp.is_demo = 0 AND cd.is_demo = 0');
    else if (scope === 'demo') clauses.push('(cp.is_demo = 1 OR cd.is_demo = 1)');

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT dr.*,
           cp.ref_code AS p_ref, cp.title AS p_title, cp.category AS p_cat, cp.status AS p_status, cp.created_at AS p_created, lp.ward_zone AS p_ward,
           cd.ref_code AS d_ref, cd.title AS d_title, cd.category AS d_cat, cd.status AS d_status, cd.created_at AS d_created, ld.ward_zone AS d_ward
         FROM duplicate_relationships dr
         JOIN complaints cp ON cp.id = dr.primary_complaint_id
         JOIN locations lp ON lp.id = cp.location_id
         JOIN complaints cd ON cd.id = dr.duplicate_complaint_id
         JOIN locations ld ON ld.id = cd.location_id
         ${where}
         ORDER BY dr.similarity_score DESC, dr.created_at DESC
         LIMIT 100`,
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json({ duplicates: rows.map(mapDuplicatePair) });
  });

  app.post('/api/duplicates/merge', requireRole('admin'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const parsed = mergeDuplicateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { relationshipId, primaryComplaintId, duplicateComplaintId, note } = parsed.data;
    if (primaryComplaintId === duplicateComplaintId) {
      res.status(400).json({ error: 'Cannot merge a complaint into itself.' });
      return;
    }

    const primary = db
      .prepare(
        `SELECT c.*, l.location_context, l.latitude, l.longitude
         FROM complaints c JOIN locations l ON l.id = c.location_id WHERE c.id = ?`,
      )
      .get(primaryComplaintId) as Record<string, unknown> | undefined;
    const duplicate = db
      .prepare(
        `SELECT c.*, l.latitude, l.longitude
         FROM complaints c JOIN locations l ON l.id = c.location_id WHERE c.id = ?`,
      )
      .get(duplicateComplaintId) as Record<string, unknown> | undefined;

    if (!primary || !duplicate) {
      res.status(404).json({ error: 'One or both complaints were not found.' });
      return;
    }
    if (Number(primary.is_demo) !== Number(duplicate.is_demo)) {
      res.status(400).json({ error: 'Cannot merge a live report with a sample pilot record.' });
      return;
    }
    if (String(duplicate.status) === 'duplicate_merged') {
      res.status(409).json({ error: 'That complaint has already been merged.' });
      return;
    }

    const now = new Date().toISOString();
    const nextDupCount = Number(primary.duplicate_count ?? 0) + 1;
    const hoursPending = Math.max(0, (Date.now() - Date.parse(String(primary.created_at))) / 3600000);
    const updatedPriority = calculatePriority({
      category: String(primary.category) as IssueCategory,
      severity: String(primary.severity) as Severity,
      safetyRisk: String(primary.public_safety_risk) as SafetyRisk,
      locationContext: String(primary.location_context) as LocationContext,
      nearbySameCategoryCount: Number(primary.recurrence_count ?? 0),
      duplicateCount: nextDupCount,
      hoursPending,
    });
    const dist = haversineMeters(
      Number(primary.latitude),
      Number(primary.longitude),
      Number(duplicate.latitude),
      Number(duplicate.longitude),
    );

    db.exec('BEGIN');
    try {
      db.prepare(
        `UPDATE complaints
         SET status = 'duplicate_merged', merged_into_id = ?, updated_at = ?
         WHERE id = ?`,
      ).run(primaryComplaintId, now, duplicateComplaintId);

      db.prepare(
        `UPDATE complaints
         SET duplicate_count = ?, priority_score = ?, priority_band = ?,
             priority_breakdown_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        nextDupCount,
        updatedPriority.score,
        updatedPriority.band,
        JSON.stringify(updatedPriority),
        now,
        primaryComplaintId,
      );

      if (relationshipId) {
        db.prepare(
          `UPDATE duplicate_relationships
           SET status = 'confirmed_merged', reviewed_by = ?, reviewed_at = ?
           WHERE id = ?`,
        ).run(user.id, now, relationshipId);
      } else {
        db.prepare(
          `INSERT INTO duplicate_relationships (
            id, primary_complaint_id, duplicate_complaint_id, similarity_score,
            distance_meters, detection_method, status, reviewed_by, created_at, reviewed_at
          ) VALUES (?, ?, ?, 1.0, ?, 'admin_manual', 'confirmed_merged', ?, ?, ?)
          ON CONFLICT(primary_complaint_id, duplicate_complaint_id)
          DO UPDATE SET status = 'confirmed_merged', reviewed_by = excluded.reviewed_by, reviewed_at = excluded.reviewed_at`,
        ).run(crypto.randomUUID(), primaryComplaintId, duplicateComplaintId, dist, user.id, now, now);
      }

      db.prepare(
        `INSERT INTO status_history (
          id, complaint_id, from_status, to_status, changed_by,
          changed_by_name, changed_by_role, note, is_internal, created_at
        ) VALUES (?, ?, ?, 'duplicate_merged', ?, ?, 'admin', ?, 0, ?)`,
      ).run(
        crypto.randomUUID(),
        duplicateComplaintId,
        String(duplicate.status),
        user.id,
        user.full_name,
        note || `Merged as duplicate into ${String(primary.ref_code)}. Follow updates on that reference.`,
        now,
      );

      db.prepare(
        `INSERT INTO status_history (
          id, complaint_id, from_status, to_status, changed_by,
          changed_by_name, changed_by_role, note, is_internal, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'admin', ?, 0, ?)`,
      ).run(
        crypto.randomUUID(),
        primaryComplaintId,
        String(primary.status),
        String(primary.status),
        user.id,
        user.full_name,
        `Linked duplicate report ${String(duplicate.ref_code)}. Priority recalculated to ${updatedPriority.score}/100.`,
        now,
      );

      if (duplicate.reporter_id) {
        createNotification(db, {
          userId: String(duplicate.reporter_id),
          complaintId: primaryComplaintId,
          title: `${String(duplicate.ref_code)} linked to ${String(primary.ref_code)}`,
          message: `An administrator confirmed your report matches an existing ticket (${String(primary.ref_code)}). Track progress there.`,
          type: 'duplicate',
        });
      }

      logAudit(db, {
        actorId: user.id,
        actorName: user.full_name,
        actorRole: 'admin',
        action: 'duplicate_merged',
        entityType: 'complaint',
        entityId: primaryComplaintId,
        details: {
          primaryRef: primary.ref_code,
          duplicateRef: duplicate.ref_code,
          newPriorityScore: updatedPriority.score,
        },
        ipHash: hashIp(req.ip),
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Merge duplicate error:', err);
      res.status(500).json({ error: 'Unable to merge duplicate report.' });
      return;
    }

    res.json({ ok: true, primaryRefCode: String(primary.ref_code), newPriorityScore: updatedPriority.score });
  });

  app.post('/api/duplicates/:id/dismiss', requireRole('admin'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const now = new Date().toISOString();
    const result = db
      .prepare(
        "UPDATE duplicate_relationships SET status = 'dismissed', reviewed_by = ?, reviewed_at = ? WHERE id = ?",
      )
      .run(req.user!.id, now, id);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Duplicate flag not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // ==================== NOTIFICATIONS ====================

  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        `SELECT n.*, c.ref_code
         FROM notifications n
         LEFT JOIN complaints c ON c.id = n.complaint_id
         WHERE n.user_id = ?
         ORDER BY n.created_at DESC
         LIMIT 80`,
      )
      .all(req.user!.id) as Array<Record<string, unknown>>;
    const unreadCount = rows.filter((r) => Number(r.is_read) === 0).length;
    res.json({ notifications: rows.map(mapNotification), unreadCount });
  });

  app.patch('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
      id,
      req.user!.id,
    );
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(req.user!.id);
    res.json({ ok: true });
  });

  // ==================== ANALYTICS & EXPORTS (ADMIN) ====================

  app.get('/api/analytics', requireRole('admin'), (req, res) => {
    const scope = parseScope(req.query.scope, 'live');
    res.json({ analytics: computeAnalytics(db, scope) });
  });

  app.get('/api/analytics/export', requireRole('admin'), (req: AuthedRequest, res) => {
    const scope = parseScope(req.query.scope, 'live');
    const format = String(req.query.format || 'csv').toLowerCase();
    const dateStamp = new Date().toISOString().slice(0, 10);

    logAudit(db, {
      actorId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: 'admin',
      action: 'report_exported',
      entityType: 'analytics',
      details: { scope, format },
      ipHash: hashIp(req.ip),
    });

    if (format === 'json') {
      const analytics = computeAnalytics(db, scope);
      const where = scope === 'live' ? 'c.is_demo = 0' : scope === 'demo' ? 'c.is_demo = 1' : '1 = 1';
      const rows = db
        .prepare(`${COMPLAINT_SELECT_SQL} WHERE ${where} ORDER BY c.created_at DESC`)
        .all() as Array<Record<string, unknown>>;
      const anonymized = rows.map((r) =>
        mapComplaintSummary(r, {
          user: null,
          includeExactLocation: true,
          includeReporterPii: false,
        }),
      );
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="civicpulse-${scope}-${dateStamp}.json"`);
      res.send(JSON.stringify({ exportedAt: new Date().toISOString(), scope, analytics, complaints: anonymized }, null, 2));
      return;
    }

    const csv = exportComplaintsToCsv(db, scope);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="civicpulse-${scope}-${dateStamp}.csv"`);
    res.send(csv);
  });

  // ==================== ADMIN MANAGEMENT ====================

  app.get('/api/admin/users', requireRole('admin'), (_req, res) => {
    const rows = db
      .prepare(
        `SELECT u.*, d.name AS department_name
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
         ORDER BY CASE u.role WHEN 'admin' THEN 1 WHEN 'field_officer' THEN 2 ELSE 3 END, u.created_at DESC`,
      )
      .all() as unknown as DbUserRow[];
    res.json({ users: rows.map(mapUserPublic) });
  });

  app.post('/api/admin/users', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = adminCreateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const { fullName, email, password, phone, role, departmentId, zone } = parsed.data;
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    if (departmentId) {
      const dept = db.prepare('SELECT id FROM departments WHERE id = ?').get(departmentId);
      if (!dept) {
        res.status(400).json({ error: 'Selected department does not exist.' });
        return;
      }
    }
    const now = new Date().toISOString();
    const userId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO users (
        id, email, password_hash, full_name, phone, role, department_id, zone,
        preferred_language, default_share_exact_publicly, email_notifications, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'en', 0, 1, 1, ?, ?)`,
    ).run(
      userId,
      email,
      hashPassword(password),
      fullName,
      phone || null,
      role,
      departmentId || null,
      zone || null,
      now,
      now,
    );

    logAudit(db, {
      actorId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: 'admin',
      action: 'user_created',
      entityType: 'user',
      entityId: userId,
      details: { email, role, departmentId: departmentId || null },
      ipHash: hashIp(req.ip),
    });

    res.status(201).json({ user: mapUserPublic(getUserById(userId)!) });
  });

  app.patch('/api/admin/users/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const target = getUserById(id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const parsed = adminUpdateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const nextRole = parsed.data.role ?? target.role;
    const nextActive = parsed.data.isActive !== undefined ? parsed.data.isActive : target.is_active === 1;
    if (id === req.user!.id && (nextRole !== 'admin' || !nextActive)) {
      res.status(400).json({ error: 'You cannot demote or deactivate your own administrator account.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users
       SET role = ?, department_id = ?, zone = ?, is_active = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextRole,
      parsed.data.departmentId !== undefined ? (parsed.data.departmentId || null) : target.department_id,
      parsed.data.zone !== undefined ? (parsed.data.zone || null) : target.zone,
      nextActive ? 1 : 0,
      now,
      id,
    );

    if (!nextActive || nextRole !== target.role) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }

    logAudit(db, {
      actorId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: 'admin',
      action: 'user_updated',
      entityType: 'user',
      entityId: id,
      details: { role: nextRole, isActive: nextActive },
      ipHash: hashIp(req.ip),
    });

    res.json({ user: mapUserPublic(getUserById(id)!) });
  });

  app.get('/api/admin/departments', requireRole('admin'), (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM departments ORDER BY name ASC')
      .all() as Array<Record<string, unknown>>;
    res.json({ departments: rows.map(mapDepartment) });
  });

  app.post('/api/admin/departments', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = createDepartmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const d = parsed.data;
    const dup = db
      .prepare('SELECT id FROM departments WHERE LOWER(name) = LOWER(?) OR code = ?')
      .get(d.name, d.code);
    if (dup) {
      res.status(409).json({ error: 'A department with that name or code already exists.' });
      return;
    }
    const id = `dept-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO departments (
        id, name, code, description, default_categories_json, contact_email,
        sla_ack_hours, sla_resolve_hours, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      id,
      d.name,
      d.code,
      d.description,
      JSON.stringify(d.defaultCategories),
      d.contactEmail || null,
      d.slaAckHours,
      d.slaResolveHours,
      now,
    );
    logAudit(db, {
      actorId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: 'admin',
      action: 'department_created',
      entityType: 'department',
      entityId: id,
      details: { name: d.name, code: d.code },
      ipHash: hashIp(req.ip),
    });
    const row = db.prepare('SELECT * FROM departments WHERE id = ?').get(id) as Record<string, unknown>;
    res.status(201).json({ department: mapDepartment(row) });
  });

  app.patch('/api/admin/departments/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.prepare('SELECT * FROM departments WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Department not found.' });
      return;
    }
    const parsed = updateDepartmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: zodErrorMessage(parsed.error) });
      return;
    }
    const d = parsed.data;
    db.prepare(
      `UPDATE departments
       SET name = ?, code = ?, description = ?, default_categories_json = ?,
           contact_email = ?, sla_ack_hours = ?, sla_resolve_hours = ?, is_active = ?
       WHERE id = ?`,
    ).run(
      d.name ?? String(existing.name),
      d.code ?? String(existing.code),
      d.description ?? String(existing.description),
      d.defaultCategories ? JSON.stringify(d.defaultCategories) : String(existing.default_categories_json),
      d.contactEmail !== undefined ? (d.contactEmail || null) : (existing.contact_email ? String(existing.contact_email) : null),
      d.slaAckHours ?? Number(existing.sla_ack_hours),
      d.slaResolveHours ?? Number(existing.sla_resolve_hours),
      d.isActive !== undefined ? (d.isActive ? 1 : 0) : Number(existing.is_active),
      id,
    );
    const row = db.prepare('SELECT * FROM departments WHERE id = ?').get(id) as Record<string, unknown>;
    res.json({ department: mapDepartment(row) });
  });

  app.get('/api/admin/audit-logs', requireRole('admin'), (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    const rows = db
      .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    res.json({ logs: rows.map(mapAuditLog) });
  });

  app.post('/api/admin/demo-data', requireRole('admin'), (req: AuthedRequest, res) => {
    const result = loadDemoPilotData(db);
    logAudit(db, {
      actorId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: 'admin',
      action: 'demo_data_loaded',
      entityType: 'system',
      details: { inserted: result.inserted },
      ipHash: hashIp(req.ip),
    });
    res.json({ ok: true, inserted: result.inserted });
  });

  app.delete('/api/admin/demo-data', requireRole('admin'), (req: AuthedRequest, res) => {
    const result = clearDemoPilotData(db);
    logAudit(db, {
      actorId: req.user!.id,
      actorName: req.user!.full_name,
      actorRole: 'admin',
      action: 'demo_data_cleared',
      entityType: 'system',
      details: { deleted: result.deleted },
      ipHash: hashIp(req.ip),
    });
    res.json({ ok: true, deleted: result.deleted });
  });

  // 404 JSON fallback for unknown /api routes.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return {
    app,
    db,
    uploadsDir,
    close: () => {
      try {
        db.close();
      } catch {
        // ignore if already closed
      }
    },
  };
}
