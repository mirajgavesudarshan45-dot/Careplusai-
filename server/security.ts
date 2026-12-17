import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { getSessionSecret, MAX_IMAGE_BYTES } from './config.ts';

const SCRYPT_KEYLEN = 64;
const SCRYPT_COST = 16384;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_COST }).toString('hex');
  return `scrypt$${SCRYPT_COST}$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'scrypt') return false;
  const cost = Number(parts[1]);
  const salt = parts[2];
  const expectedHex = parts[3];
  if (!Number.isFinite(cost) || !salt || !expectedHex) return false;
  try {
    const expected = Buffer.from(expectedHex, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length, { N: cost });
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  const maxLen = Math.max(bufA.length, bufB.length, 1);
  const padA = Buffer.alloc(maxLen);
  const padB = Buffer.alloc(maxLen);
  bufA.copy(padA);
  bufB.copy(padB);
  const equalContent = crypto.timingSafeEqual(padA, padB);
  return equalContent && bufA.length === bufB.length;
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

export function hashIp(ip: string | undefined): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(ip || 'unknown')
    .digest('hex')
    .slice(0, 24);
}

export interface ValidatedImage {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
  sizeBytes: number;
}

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

/**
 * Verifies file size, declared MIME type, and actual binary magic bytes.
 * Rejects SVG, HTML, executables, and polyglot files masquerading as images.
 */
export function validateImageBuffer(
  buffer: Buffer,
  declaredMime: string | undefined,
): { ok: true; value: ValidatedImage } | { ok: false; error: string } {
  if (!buffer || buffer.length < 12) {
    return { ok: false, error: 'Image file is empty or unreadable.' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, error: 'Image exceeds the 5 MB file size limit.' };
  }
  const normalizedMime = (declaredMime || '').toLowerCase().trim();
  if (normalizedMime && !ALLOWED_MIMES.has(normalizedMime)) {
    return { ok: false, error: 'Only JPEG, PNG, and WebP images are accepted.' };
  }

  // Check JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    if (normalizedMime && normalizedMime !== 'image/jpeg' && normalizedMime !== 'image/jpg') {
      return { ok: false, error: 'File contents do not match declared MIME type.' };
    }
    return { ok: true, value: { mimeType: 'image/jpeg', extension: 'jpg', sizeBytes: buffer.length } };
  }

  // Check PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    if (normalizedMime && normalizedMime !== 'image/png') {
      return { ok: false, error: 'File contents do not match declared MIME type.' };
    }
    return { ok: true, value: { mimeType: 'image/png', extension: 'png', sizeBytes: buffer.length } };
  }

  // Check WebP: RIFF .... WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    if (normalizedMime && normalizedMime !== 'image/webp') {
      return { ok: false, error: 'File contents do not match declared MIME type.' };
    }
    return { ok: true, value: { mimeType: 'image/webp', extension: 'webp', sizeBytes: buffer.length } };
  }

  return { ok: false, error: 'Unsupported or invalid image format. Upload JPEG, PNG, or WebP.' };
}

export function sanitizeDisplayFilename(name: string | undefined): string {
  const base = path.basename(name || 'upload.jpg').replace(/[^\w.\-\s]/g, '_');
  return base.slice(0, 120) || 'upload.jpg';
}

export function saveValidatedImage(
  uploadsDir: string,
  buffer: Buffer,
  validated: ValidatedImage,
): { storageFilename: string; resolvedPath: string } {
  fs.mkdirSync(uploadsDir, { recursive: true });
  const storageFilename = `${crypto.randomUUID()}.${validated.extension}`;
  const baseDir = path.resolve(uploadsDir);
  const resolvedPath = path.resolve(baseDir, storageFilename);
  if (!resolvedPath.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  fs.writeFileSync(resolvedPath, buffer, { mode: 0o600 });
  return { storageFilename, resolvedPath };
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  bucket: string;
  disabled?: boolean;
}) {
  const hits = new Map<string, number[]>();

  return function rateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
    if (options.disabled) {
      next();
      return;
    }
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const key = `${options.bucket}:${req.ip || 'local'}`;
    const existing = hits.get(key) ?? [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= options.maxRequests) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: 'Too many requests. Please wait a moment and try again.',
        retryAfterSeconds,
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);

    // Occasional cleanup to prevent unbounded growth.
    if (hits.size > 2000) {
      for (const [k, list] of hits.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          hits.delete(k);
        }
      }
    }

    next();
  };
}
