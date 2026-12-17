import crypto from 'node:crypto';
import path from 'node:path';

export const DEFAULT_DATA_DIR = path.resolve(process.cwd(), process.env.DATA_DIR || 'data');
export const DEFAULT_UPLOADS_DIR = path.join(DEFAULT_DATA_DIR, 'uploads');
export const DEFAULT_DB_PATH = path.join(DEFAULT_DATA_DIR, 'civicpulse.db');

export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMAGES_PER_UPLOAD = 3;

export const SAMPLE_ASSETS = {
  pothole: '/src/assets/images/sample_pothole_road_1797484064420.jpg',
  waterLeak: '/src/assets/images/sample_water_leak_1797484064185.jpg',
  streetlight: '/src/assets/images/sample_streetlight_broken_1797484065475.jpg',
  drainageAfter: '/src/assets/images/sample_drainage_after_1797484065801.jpg',
} as const;

export const ALLOWED_SAMPLE_ASSET_URLS = new Set<string>(Object.values(SAMPLE_ASSETS));

// Ephemeral in-memory fallback when SESSION_SECRET is unset (never stored in .env.example).
const runtimeFallbackSecret = crypto.randomBytes(32).toString('hex');

export function getSessionSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : runtimeFallbackSecret;
}

export function getAdminPasscode(): string | null {
  const value = process.env.ADMIN_PASSCODE?.trim();
  return value && value.length > 0 ? value : null;
}

export function getGeminiApiKey(): string | null {
  const value = process.env.GEMINI_API_KEY?.trim();
  if (!value || value === 'MY_GEMINI_API_KEY') return null;
  return value;
}
