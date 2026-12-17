# CivicPulse AI — Deployment Guide

## Prerequisites

- **Node.js 22.14+** (uses built-in `node:sqlite` and native TypeScript type stripping for `node server.ts`).
- A **Google Gemini API key** (`GEMINI_API_KEY`) for live multimodal analysis (`gemini-4-hydrogen`) and duplicate embeddings (`gemini-embedding-2`).

---

## Environment Variables

Configure these in your hosting platform's secret manager (never commit `.env`):

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | Yes (for AI) | Server-side Gemini API key. Never exposed to the browser. |
| `APP_URL` | Recommended | Public base URL of the deployed service. |
| `ADMIN_PASSCODE` | Recommended | Server-side administrator passcode. When set, disables the public first-run admin claim screen. |
| `PORT` | Optional | HTTP listening port (defaults to `3000`). |
| `DATA_DIR` | Optional | Directory for SQLite database and uploaded images (defaults to `./data`). Mount a persistent volume here. |

> Session signing tokens automatically use an ephemeral cryptographically random 32-byte key on startup (or an environment-provided key when persisting sessions across restarts).

---

## Building & Running (Single Container / Node Service)

```bash
npm ci
npm run build
NODE_ENV=production node server.ts
```

In production mode (`NODE_ENV=production`), `server.ts` serves the compiled Vite bundle from `dist/` and mounts all `/api/*` endpoints on the same origin and port (`3000` by default).

### Persistent Storage Note

If deploying on an ephemeral filesystem (such as Cloud Run without a volume mount), mount a persistent disk at `DATA_DIR` for `civicpulse.db` and `uploads/`, **or** migrate the database and object storage using the PostgreSQL path below.

---

## Migrating to PostgreSQL / Supabase

A matching 12-table production schema (with `UUID`, `TIMESTAMPTZ`, `BOOLEAN`, `JSONB`, check constraints, foreign keys, and all 17 indexes) is provided at:

```
docs/schema.postgres.sql
```

1. Provision a PostgreSQL 14+ instance (Cloud SQL, Supabase, Neon, or RDS).
2. Apply `docs/schema.postgres.sql` using `psql` or the Supabase SQL Editor.
3. Replace `node:sqlite` queries in `server/` with parameterized `pg` queries (converting `?` placeholders to `$1, $2, ...`) and move uploaded images from local disk (`uploads/`) to private object storage (GCS / S3 / Supabase Storage) served via the existing authorized `/api/uploads/:filename` handler.

---

## Pre-Launch Security Checklist

- [ ] **Claim the first administrator account** immediately after launch **or** set `ADMIN_PASSCODE` in environment secrets before sharing the URL.
- [ ] Verify `GEMINI_API_KEY` is configured as a server-side secret only.
- [ ] Run behind HTTPS with `trust proxy` enabled (already set in `server/app.ts`).
- [ ] Confirm `DATA_DIR` sits on persistent storage (or migrate to PostgreSQL + private object storage).
- [ ] Optionally remove the 8 sample pilot records via **Admin Dashboard → Data Controls → Clear sample data** before opening to real residents.
