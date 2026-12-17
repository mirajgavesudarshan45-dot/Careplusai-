# CivicPulse AI

**Report. Detect. Prioritize. Resolve.**

CivicPulse AI is an AI-assisted civic issue reporting, explainable triage, duplicate detection, and transparent resolution tracking web platform designed for Indian campuses, residential communities, and local civic pilots.

> **Pilot Disclaimer:** CivicPulse AI is an independent pilot platform and is **not** connected to any official municipal grievance portal or emergency dispatch system. AI-generated categories and priority scores are suggestions for human triage review only. For immediate life-safety hazards, contact local emergency services (**112**).

---

## Application Modules (12)

1. **Landing Page** — Product overview, live-vs-sample summary strip, workflow walkthrough, and category showcase.
2. **Authentication** — Citizen self-registration, standard sign-in, first-run administrator claim, or `ADMIN_PASSCODE` override.
3. **Citizen Dashboard** — Submission metrics, personal complaint history, and interactive map of submitted reports.
4. **Complaint Reporting Module** — Guided reporting across 7 issue categories, up to 3 photos (JPEG/PNG/WebP), GPS or manual map pin, and privacy masking toggle.
5. **AI Analysis Screen** — Multimodal Gemini classification, structured report rewriting (including Indian languages), missing-detail prompts, confidence score, manual override, and 5-factor priority breakdown.
6. **Interactive Complaint Map** — Leaflet + OpenStreetMap pin map with category/status/priority/scope filters, hotspot grid overlay, and privacy-rounded coordinates (~110 m).
7. **Complaint Tracking** — Public reference-code lookup (`CP-YYYY-NNNN` or `CP-DEMO-YYYY-NNNN`) with status timeline, priority breakdown, evidence photos, and citizen outcome verification/feedback.
8. **Administrator Dashboard** — Triage queue, verification/override controls, department & officer assignment, duplicate merge/dismiss queue, staff & department management, sample pilot data controls, and audit logs.
9. **Field Officer Dashboard** — Assigned and unclaimed team queue sorted by priority, OpenStreetMap navigation link, progress updates, and before/progress/after evidence uploads.
10. **Analytics & Reporting** — Strict `Live` vs `Sample Pilot` scope toggle, acknowledgement & resolution averages, verified closure rate, duplicate frequency, repeat issue rate, satisfaction rating, AI correction rate, Recharts visualizations, and CSV/JSON export.
11. **Notification Centre** — Role-scoped unread updates with mark-read actions and deep links to complaint references.
12. **User Profile & Settings** — Profile details, preferred language (`en`, `hi`, `mr`, `ta`, `te`, `kn`, `bn`), default public location privacy toggle, and password change.

---

## Architecture & Stack Note

To run natively and reliably as a single full-stack service inside this Node.js runtime, the live application uses TypeScript across both frontend and backend rather than Next.js + Python FastAPI:

| Layer | Technology (Exact `package.json` Range) |
| --- | --- |
| Frontend | `react` `^19.0.1`, `react-dom` `^19.0.1`, `vite` `^8.3.0`, `typescript` `^7.0.2` |
| Styling & Icons | `tailwindcss` `^4.3.3`, `@tailwindcss/vite` `^4.3.3`, `lucide-react` `^0.546.0` |
| Maps & Charts | `leaflet` `^1.9.4` (OpenStreetMap tiles), `recharts` `^3.11.3` |
| Backend & Validation | `express` `^4.21.2`, `zod` `^4.6.7`, `multer` `^2.5.0`, `dotenv` `^17.2.3`, `tsx` `^4.21.0` |
| Database (Live) | Node 22 built-in `node:sqlite` (`DatabaseSync`) persisted to `data/civicpulse.db` (12 tables, 17 indexes, WAL mode) |
| Database (Production Migration) | PostgreSQL / Supabase reference schema at `docs/schema.postgres.sql` |
| AI / ML | `@google/genai` `^2.4.0` — `gemini-4-hydrogen` (multimodal vision + structured JSON analysis via Interactions API) and `gemini-embedding-2` (semantic embeddings for duplicate detection) |

---

## AI & ML Capabilities

- **Computer Vision & Report Assistant (`server/ai.ts`)**: Calls `gemini-4-hydrogen` via `ai.interactions.create` with strict JSON schema output to inspect uploaded photos and text (supporting Indian languages), return predicted category + confidence + visual evidence + structured English summary + missing details. Citizens and admins can always override suggestions manually. When `GEMINI_API_KEY` is missing or unreachable, the API returns an honest error (`503` / `502`) rather than fabricated results.
- **Explainable 5-Factor Priority Engine (`src/shared/priorityEngine.ts`)**:
  - Issue severity: **30%**
  - Public safety risk: **30%**
  - Location context: **15%**
  - Recurrence & linked duplicates: **15%**
  - Time pending (linear up to 7-day cap): **10%**
  - Bands: `low` (0–39), `medium` (40–64), `high` (65–82), `urgent` (83–100). Exposed `open_manhole` reports receive a minimum review score floor of **70**.
- **Duplicate Detection (`src/shared/similarity.ts`)**: Combines `gemini-embedding-2` cosine similarity (55%), Haversine geographic proximity up to 600 m (30%), and category match (15%). When embeddings are unavailable or skipped, uses transparent distance + category + lexical Jaccard scoring (`proximity_lexical`). Administrators review and confirm merges manually; live and sample records can never be merged together.

---

## Security & Privacy Controls

- **Authentication & Sessions**: `scrypt` password hashing with random per-user 16-byte salts and `crypto.timingSafeEqual` verification. Opaque 256-bit Bearer tokens stored strictly in React memory (never `localStorage` or `sessionStorage`), backed by HMAC-SHA256 hashed, expiring, revocable `sessions` rows.
- **Role-Based Access Control**: Public registration always creates `citizen` accounts (ignoring any client-supplied role). First administrator setup uses an atomic `BEGIN IMMEDIATE` claim endpoint (`POST /api/auth/claim-admin`) that locks after one claim with `409 Conflict`, or is replaced by `ADMIN_PASSCODE` when set in the environment. Field officers cannot self-verify closure or reject reports.
- **Privacy**: Citizens can only inspect their own full reports. Public map pins and tracker views omit reporter PII, hide internal dispatch notes, and round coordinates to 3 decimal places (~110 m) whenever `shareExactPublicly` is unchecked.
- **Upload Safety**: 5 MB per file, max 3 files, declared MIME + binary magic-byte inspection (JPEG/PNG/WebP only — blocks SVG/HTML/executables), UUID storage filenames, path containment verification, and `Content-Security-Policy: default-src 'none'; sandbox` on downloads.
- **Hardening**: Zod validation on all routes, parameterized SQL statements, sliding-window rate limits (general, auth, AI, submissions), RFC 4180 CSV export with formula-injection neutralization, and server-side audit logging (`audit_logs`) with HMAC-hashed client IPs.
- **Honest Sample Data**: Initial empty databases load 8 clearly labeled `is_demo = 1` sample pilot records (with `reporter_id = NULL` and **zero** seeded login accounts or passwords) and keep them strictly separate from live metrics.

---

## Local Setup & Scripts

1. Copy `.env.example` to `.env` and set `GEMINI_API_KEY` (and optionally `ADMIN_PASSCODE`).
2. Install dependencies: `npm install`
3. Start the dev server (port 3000): `npm run dev`
4. Run automated tests: `npm test`
5. Type-check: `npm run lint`
6. Build for production: `npm run build`
7. Start production server (Node 22+): `npm start`

---

## 10-Step Live Demo Walkthrough

1. Open `#/auth` and claim the first administrator account (or sign in using `ADMIN_PASSCODE`).
2. In the Admin Dashboard, create a Field Officer account (assigned to *Roads & Pavements*).
3. Sign out and register a Citizen account.
4. Open **Report Issue**, describe a pothole (in English, Hindi, Marathi, etc.), attach a photo, drop a pin, and click **Analyze with AI**.
5. Review the predicted category, confidence, structured summary, priority breakdown, and nearby duplicate check; adjust any field if needed and submit.
6. Sign in as Administrator, review the new report, verify/override triage priority, and assign it to the Field Officer.
7. Sign in as Field Officer, move the report to **In Progress**, upload an after-repair photo, and move it to **Pending Verification**.
8. Sign in as Administrator, inspect the before/after evidence, and mark the report **Resolved**.
9. Sign in as the Citizen, open the notification or track by reference code, confirm the outcome, and submit a 1–5 rating to transition to **Verified Closed**.
10. Open **Analytics** (Admin) to compare `Live` vs `Sample Pilot` metrics and export CSV or JSON reports.
