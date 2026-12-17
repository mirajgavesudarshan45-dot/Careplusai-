import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  CATEGORY_DESCRIPTIONS,
  CATEGORY_LABELS,
  ISSUE_CATEGORIES,
} from '../shared/types.ts';
import type { AnalyticsSummary, PublicComplaintPin } from '../shared/types.ts';
import { apiRequest } from '../lib/api.ts';
import { formatDurationHours, HERO_IMAGE_URL } from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { CivicMap } from '../components/CivicMap.tsx';
import { PublicHeader } from '../components/PublicHeader.tsx';
import { SafeImage } from '../components/SafeImage.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface LandingPageProps {
  onNavigate: (route: AppRoute, param?: string) => void;
}

export function LandingPage({ onNavigate }: LandingPageProps) {
  const { user, bootstrap } = useAuth();
  const [scope, setScope] = useState<'live' | 'demo'>('live');
  const [stats, setStats] = useState<AnalyticsSummary | null>(null);
  const [pins, setPins] = useState<PublicComplaintPin[]>([]);
  const [loading, setLoading] = useState(true);
  const [scopeInitialized, setScopeInitialized] = useState(false);

  // Default to live counts; automatically show sample pilot preview if live is empty and demo exists.
  useEffect(() => {
    if (!bootstrap || scopeInitialized) return;
    if (bootstrap.counts.live === 0 && bootstrap.counts.demo > 0) {
      setScope('demo');
    }
    setScopeInitialized(true);
  }, [bootstrap, scopeInitialized]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      apiRequest<AnalyticsSummary>(`/api/analytics/public?scope=${scope}`),
      apiRequest<{ pins: PublicComplaintPin[] }>(`/api/complaints/public?scope=${scope}`),
    ])
      .then(([analyticsData, pinData]) => {
        if (!active) return;
        setStats(analyticsData);
        setPins(pinData.pins);
      })
      .catch(() => {
        if (!active) return;
        setStats(null);
        setPins([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope]);

  const handlePrimaryCta = () => {
    if (user) {
      onNavigate('report');
    } else {
      onNavigate('auth');
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex flex-col">
      <PublicHeader currentRoute="landing" onNavigate={onNavigate} />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="bg-white border-b border-[#E2E8F0]">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-5 flex flex-col justify-center">
              <p className="text-xs font-medium text-[#1D4ED8]">
                Report. Detect. Prioritize. Resolve.
              </p>
              <h1 className="mt-3 text-[clamp(2.25rem,3.8vw,3.5rem)] font-bold leading-[1.08] text-[#0B192C] text-balance">
                Clearer civic reporting from street photo to verified repair.
              </h1>
              <p className="mt-5 text-base text-[#475569] leading-relaxed max-w-[48ch]">
                CivicPulse AI gives residents, campus teams, and field officers one workspace to
                submit geotagged issues, run explainable AI triage, flag duplicates, and track every
                status update to verified closure.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-5">
                <button
                  type="button"
                  onClick={handlePrimaryCta}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap"
                >
                  <span>Report an Issue</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('track')}
                  className="text-sm font-medium text-[#0B192C] hover:text-[#1D4ED8] underline underline-offset-4 transition-colors whitespace-nowrap"
                >
                  Track an existing report
                </button>
              </div>

              <p className="mt-8 text-xs text-[#64748B] leading-relaxed">
                Designed for campus and residential community pilots. Independent platform — not
                affiliated with or directly integrated into official municipal helplines.
              </p>
            </div>

            <div className="lg:col-span-7 flex">
              <div className="w-full rounded-lg overflow-hidden border border-[#E2E8F0] bg-[#0B192C] aspect-[16/10] lg:aspect-auto lg:min-h-[420px]">
                <SafeImage
                  src={HERO_IMAGE_URL}
                  alt="Civil engineer inspecting a modern tree-lined Indian campus avenue with a tablet"
                  className="w-full h-full object-cover object-center"
                  fallbackLabel="CivicPulse AI field inspection"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Honest, Live-vs-Sample KPI Strip (full width below hero split) */}
        <section className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-10 pb-14">
          <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
            <div>
              <h2 className="text-lg font-semibold text-[#0B192C]">Current workspace figures</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                {scope === 'live'
                  ? 'Showing live records submitted by registered users. Zero fabricated metrics.'
                  : 'Showing the clearly labeled sample pilot dataset loaded for walkthrough testing.'}
              </p>
            </div>
            <div className="inline-flex items-center p-1 bg-[#E8EEF5] rounded-md" role="group" aria-label="Dataset selector">
              <button
                type="button"
                onClick={() => setScope('live')}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap tabular-nums ${
                  scope === 'live'
                    ? 'bg-white text-[#0B192C] shadow-xs'
                    : 'text-[#475569] hover:text-[#0B192C]'
                }`}
              >
                Live data ({bootstrap?.counts.live ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setScope('demo')}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap tabular-nums ${
                  scope === 'demo'
                    ? 'bg-white text-[#0B192C] shadow-xs'
                    : 'text-[#475569] hover:text-[#0B192C]'
                }`}
              >
                Sample pilot ({bootstrap?.counts.demo ?? 0})
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-[#E2E8F0] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
            <div className="p-6">
              <p className="text-xs text-[#64748B]">
                {scope === 'demo' ? 'Sample reports logged' : 'Live reports logged'}
              </p>
              <p className="mt-2 font-display text-3xl font-bold text-[#0B192C] tabular-nums">
                {loading ? '—' : (stats?.counts.total ?? 0)}
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs text-[#64748B]">Open in progress</p>
              <p className="mt-2 font-display text-3xl font-bold text-[#0B192C] tabular-nums">
                {loading ? '—' : (stats?.counts.openTotal ?? 0)}
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs text-[#64748B]">Resolved &amp; verified</p>
              <p className="mt-2 font-display text-3xl font-bold text-[#0B192C] tabular-nums">
                {loading
                  ? '—'
                  : (stats?.counts.resolved ?? 0) + (stats?.counts.verifiedClosed ?? 0)}
              </p>
            </div>
            <div className="p-6">
              <p className="text-xs text-[#64748B]">Average acknowledgement</p>
              <p className="mt-2 font-display text-2xl font-bold text-[#0B192C] tabular-nums">
                {loading ? '—' : formatDurationHours(stats?.pilotMetrics.avgAckHours)}
              </p>
            </div>
          </div>
        </section>

        {/* How It Works — 4-stage lifecycle */}
        <section id="workflow" className="bg-[#0B192C] text-white py-16">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-bold text-white text-balance">
                Ten steps organized into four accountable stages.
              </h2>
              <p className="mt-3 text-sm sm:text-base text-[#CBD5E1] leading-relaxed">
                Every stage keeps a timestamped history and puts human review in charge of final
                priority, duplicate merges, and closure verification.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 pt-8 border-t border-[#1B365D]">
              {[
                {
                  num: '01',
                  title: 'Report with evidence',
                  body: 'Upload up to three validated photographs, describe the problem in English or Indian languages, pin GPS or manual coordinates, and choose approximate public visibility.',
                },
                {
                  num: '02',
                  title: 'Detect & assist',
                  body: 'Gemini vision and language analysis suggests the issue category with confidence, rewrites unstructured text into a structured summary, and flags missing field details.',
                },
                {
                  num: '03',
                  title: 'Prioritize & deduplicate',
                  body: 'A transparent five-factor engine scores severity, public safety risk, location context, recurrence, and pending time while semantic embeddings surface nearby related tickets.',
                },
                {
                  num: '04',
                  title: 'Dispatch & verify',
                  body: 'Administrators verify triage and assign teams, field officers upload before-and-after evidence, and reporters confirm the outcome with structured feedback.',
                },
              ].map((step) => (
                <div key={step.num} className="space-y-2.5">
                  <p className="font-mono text-xs text-[#93C5FD] tabular-nums">{step.num}.</p>
                  <h3 className="text-base font-semibold text-white">{step.title}</h3>
                  <p className="text-sm text-[#CBD5E1] leading-relaxed">{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive Map Preview + Issue Categories */}
        <section className="max-w-[1200px] mx-auto px-4 sm:px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold text-[#0B192C]">Public issue map</h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Powered by OpenStreetMap. Reporter identities are never exposed; private pins are
                  rounded to ~110 m.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('map')}
                className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
              >
                Open full map
              </button>
            </div>
            <CivicMap
              markers={pins}
              className="h-[380px] w-full"
              showHotspots
              onSelectMarker={(ref) => onNavigate('track', ref)}
            />
          </div>

          <div className="lg:col-span-5">
            <h2 className="text-xl font-bold text-[#0B192C]">Supported civic issues</h2>
            <p className="text-xs text-[#64748B] mt-1 mb-5">
              Seven categories mapped to configurable campus or community maintenance teams.
            </p>
            <dl className="divide-y divide-[#E2E8F0] border-t border-b border-[#E2E8F0]">
              {ISSUE_CATEGORIES.map((cat) => (
                <div key={cat} className="py-3">
                  <dt className="text-sm font-semibold text-[#0B192C]">{CATEGORY_LABELS[cat]}</dt>
                  <dd className="mt-0.5 text-xs text-[#475569] leading-relaxed">
                    {CATEGORY_DESCRIPTIONS[cat]}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Role & Pilot Action Banner */}
        <section className="bg-white border-t border-[#E2E8F0] py-14">
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="max-w-2xl">
              <h2 className="text-xl font-bold text-[#0B192C]">
                Start a campus or residential community pilot
              </h2>
              <p className="mt-2 text-sm text-[#475569] leading-relaxed">
                Create a citizen account to test the full reporting and tracking lifecycle, or claim
                the initial administrator console to configure departments, add field officers, and
                review live analytics and CSV/JSON exports.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate(user ? 'report' : 'auth')}
                className="px-5 py-2.5 text-sm font-medium text-white bg-[#0B192C] hover:bg-[#10243E] rounded-md transition-colors whitespace-nowrap"
              >
                {user ? 'Submit a Report' : 'Get Started'}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="px-4 py-2.5 text-sm font-medium text-[#0B192C] border border-[#CBD5E1] hover:bg-[#F6F8FB] rounded-md transition-colors whitespace-nowrap"
              >
                View Analytics
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-[#0B192C] text-[#94A3B8] py-8">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 text-xs">
          <div>
            <span className="font-display font-semibold text-white">CivicPulse AI</span>
            <span className="mx-2" aria-hidden="true">·</span>
            <span>Report. Detect. Prioritize. Resolve.</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span>Presentation:</span>
            <a
              href="/CivicPulse_AI_Hackathon_PPT.pptx"
              download="CivicPulse_AI_Hackathon_PPT.pptx"
              className="text-[#CBD5E1] hover:text-white underline underline-offset-4 transition-colors whitespace-nowrap"
            >
              Download PPTX
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/CivicPulse_AI_Hackathon_PPT.pdf"
              download="CivicPulse_AI_Hackathon_PPT.pdf"
              className="text-[#CBD5E1] hover:text-white underline underline-offset-4 transition-colors whitespace-nowrap"
            >
              Download PDF
            </a>
          </div>
          <p>
            Pilot platform without official municipal integration. For emergencies in India, dial 112.
          </p>
        </div>
      </footer>
    </div>
  );
}
