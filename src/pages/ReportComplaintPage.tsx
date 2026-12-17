import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, LocateFixed, RefreshCw, Upload, X } from 'lucide-react';
import { calculatePriority } from '../shared/priorityEngine.ts';
import {
  CATEGORY_LABELS,
  CATEGORY_SHORT_LABELS,
  ISSUE_CATEGORIES,
  LOCATION_CONTEXT_LABELS,
  LOCATION_CONTEXTS,
  SAFETY_RISK_LABELS,
  SAFETY_RISKS,
  SEVERITY_LABELS,
  SEVERITIES,
  STATUS_LABELS,
  SUPPORTED_LANGUAGES,
} from '../shared/types.ts';
import type {
  AiAnalysisResult,
  ComplaintRecord,
  DuplicateMatch,
  IssueCategory,
  LocationContext,
  SafetyRisk,
  Severity,
} from '../shared/types.ts';
import { ApiError } from '../lib/api.ts';
import { DEFAULT_PILOT_CENTER, formatBytes, formatDate } from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { CivicMap } from '../components/CivicMap.tsx';
import { PriorityBreakdownPanel } from '../components/PriorityBreakdownPanel.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface ReportComplaintPageProps {
  onNavigate: (route: AppRoute, param?: string) => void;
  onNotify: (message: string) => void;
}

interface LocalImageFile {
  id: string;
  file: File;
  previewUrl: string;
}

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

export function ReportComplaintPage({ onNavigate, onNotify }: ReportComplaintPageProps) {
  const { user, apiFetch, refreshUnread, refreshBootstrap } = useAuth();
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Step 1: Evidence & Description
  const [images, setImages] = useState<LocalImageFile[]>([]);
  const [category, setCategory] = useState<IssueCategory>('pothole_road');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [originalLanguage, setOriginalLanguage] = useState(user?.preferredLanguage || 'en');
  const [originalDescriptionBackup, setOriginalDescriptionBackup] = useState<string | null>(null);
  const [severity, setSeverity] = useState<Severity>('medium');
  const [safetyRisk, setSafetyRisk] = useState<SafetyRisk>('medium');

  // Step 2: Location
  const [latitude, setLatitude] = useState<number>(DEFAULT_PILOT_CENTER[0]);
  const [longitude, setLongitude] = useState<number>(DEFAULT_PILOT_CENTER[1]);
  const [address, setAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [wardZone, setWardZone] = useState('');
  const [locationContext, setLocationContext] = useState<LocationContext>('residential');
  const [shareExactPublicly, setShareExactPublicly] = useState(
    Boolean(user?.defaultShareExactPublicly),
  );
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);

  // Step 3: AI Analysis & Duplicate Check
  const [analyzing, setAnalyzing] = useState(false);
  const [aiResult, setAiResult] = useState<AiAnalysisResult | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [checkingDupes, setCheckingDupes] = useState(false);
  const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
  const [dupMethod, setDupMethod] = useState<'embedding_geo' | 'proximity_lexical' | null>(null);
  const [dupWarning, setDupWarning] = useState<string | null>(null);
  const [includeDemoDupes, setIncludeDemoDupes] = useState(false);
  const [flaggedDupIds, setFlaggedDupIds] = useState<Set<string>>(new Set());

  const [stepError, setStepError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      for (const img of images) URL.revokeObjectURL(img.previewUrl);
    };
    // Cleanup on unmount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const livePriority = useMemo(
    () =>
      calculatePriority({
        category,
        severity,
        safetyRisk,
        locationContext,
        nearbySameCategoryCount: duplicates.filter((d) => d.sameCategory && !d.isDemo).length,
        duplicateCount: 0,
        hoursPending: 0,
      }),
    [category, severity, safetyRisk, locationContext, duplicates],
  );

  const handleFilesSelected = (e: ChangeEvent<HTMLInputElement>) => {
    setStepError(null);
    const chosen = Array.from(e.target.files || []);
    if (chosen.length === 0) return;
    const remaining = 3 - images.length;
    if (remaining <= 0) {
      setStepError('You can attach up to 3 photographs per report.');
      return;
    }
    const next: LocalImageFile[] = [];
    for (const file of chosen.slice(0, remaining)) {
      if (!ALLOWED_TYPES.has(file.type.toLowerCase())) {
        setStepError(`${file.name}: only JPEG, PNG, and WebP images are supported.`);
        continue;
      }
      if (file.size > MAX_BYTES) {
        setStepError(`${file.name}: exceeds the 5 MB limit.`);
        continue;
      }
      next.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (next.length > 0) setImages((prev) => [...prev, ...next]);
    e.target.value = '';
  };

  const removeImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((i) => i.id !== id);
    });
  };

  const handleUseGps = () => {
    setLocationMessage(null);
    if (!('geolocation' in navigator)) {
      setLocationMessage('Geolocation is not available in this browser. Click the map to drop a pin.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Math.round(pos.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(pos.coords.longitude * 1_000_000) / 1_000_000;
        setLatitude(lat);
        setLongitude(lng);
        setLocationMessage(
          `Captured GPS coordinates (${lat.toFixed(5)}, ${lng.toFixed(5)}, accuracy ~${Math.round(pos.coords.accuracy)} m).`,
        );
        setLocating(false);
      },
      (err) => {
        setLocationMessage(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission was declined. Click anywhere on the map to set the pin manually.'
            : 'Unable to determine GPS position right now. Click the map to set the pin manually.',
        );
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  const runAiAnalysis = async () => {
    setAnalyzing(true);
    setAiError(null);
    try {
      const fd = new FormData();
      fd.append(
        'payload',
        JSON.stringify({
          title,
          description: originalDescriptionBackup || description,
          selectedCategory: category,
          locationContext,
          latitude,
          longitude,
        }),
      );
      if (images[0]) {
        fd.append('image', images[0].file);
      }
      const res = await apiFetch<{ analysis: AiAnalysisResult }>('/api/ai/analyze', {
        method: 'POST',
        formData: fd,
      });
      setAiResult(res.analysis);
      setCategory(res.analysis.predictedCategory);
      setSeverity(res.analysis.suggestedSeverity);
      setSafetyRisk(res.analysis.publicSafetyRisk);
      if (!title.trim() && res.analysis.suggestedTitle) {
        setTitle(res.analysis.suggestedTitle);
      }
    } catch (err) {
      setAiError(
        err instanceof ApiError
          ? err.message
          : 'AI analysis could not be completed. Continue by selecting category and severity manually.',
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const runDuplicateCheck = async (withDemo = includeDemoDupes) => {
    setCheckingDupes(true);
    setDupWarning(null);
    try {
      const fd = new FormData();
      fd.append(
        'payload',
        JSON.stringify({
          title,
          description,
          category,
          latitude,
          longitude,
          includeDemo: withDemo,
        }),
      );
      if (images[0]) {
        fd.append('image', images[0].file);
      }
      const res = await apiFetch<{
        matches: DuplicateMatch[];
        method: 'embedding_geo' | 'proximity_lexical';
        aiWarning?: string | null;
      }>('/api/ai/check-duplicates', {
        method: 'POST',
        formData: fd,
      });
      setDuplicates(res.matches);
      setDupMethod(res.method);
      setDupWarning(res.aiWarning ?? null);
      setFlaggedDupIds(new Set(res.matches.filter((m) => !m.isDemo && m.combinedScore >= 0.65).map((m) => m.complaintId)));
    } catch (err) {
      setDupWarning(
        err instanceof ApiError ? err.message : 'Unable to run duplicate check right now.',
      );
    } finally {
      setCheckingDupes(false);
    }
  };

  const goToStep2 = () => {
    setStepError(null);
    if (description.trim().length < 12) {
      setStepError('Please describe the civic issue in at least 12 characters.');
      return;
    }
    setStep(2);
  };

  const goToStep3 = (triggerAi: boolean) => {
    setStepError(null);
    if (address.trim().length < 3) {
      setStepError('Enter a street name, building, or location address.');
      return;
    }
    if (wardZone.trim().length < 2) {
      setStepError('Enter the ward, sector, block, or zone.');
      return;
    }
    setStep(3);
    if (triggerAi) {
      void runAiAnalysis();
      void runDuplicateCheck(includeDemoDupes);
    }
  };

  const applyAiSuggestion = () => {
    if (!aiResult) return;
    if (!originalDescriptionBackup && description.trim() !== aiResult.structuredDescription.trim()) {
      setOriginalDescriptionBackup(description.trim());
    }
    setTitle(aiResult.suggestedTitle);
    setDescription(aiResult.structuredDescription);
    setCategory(aiResult.predictedCategory);
    setSeverity(aiResult.suggestedSeverity);
    setSafetyRisk(aiResult.publicSafetyRisk);
    onNotify('Applied structured title and description from AI assistant.');
  };

  const handleSubmit = async () => {
    setStepError(null);
    const finalTitle = title.trim() || aiResult?.suggestedTitle || `${CATEGORY_SHORT_LABELS[category]} issue at ${wardZone.trim()}`;
    if (finalTitle.length < 5) {
      setStepError('Enter a clear title (at least 5 characters).');
      return;
    }
    if (description.trim().length < 12) {
      setStepError('Description must be at least 12 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const flaggedDuplicates = duplicates
        .filter((d) => !d.isDemo && flaggedDupIds.has(d.complaintId))
        .map((d) => ({
          complaintId: d.complaintId,
          similarityScore: d.combinedScore,
          distanceMeters: d.distanceMeters,
          method: d.method,
        }));

      const fd = new FormData();
      fd.append(
        'payload',
        JSON.stringify({
          title: finalTitle,
          description: description.trim(),
          originalLanguage: aiResult?.detectedLanguage || originalLanguage,
          originalDescription: originalDescriptionBackup || undefined,
          category,
          severity,
          publicSafetyRisk: safetyRisk,
          latitude,
          longitude,
          address: address.trim(),
          landmark: landmark.trim() || undefined,
          wardZone: wardZone.trim(),
          locationContext,
          shareExactPublicly,
          aiPredictedCategory: aiResult?.predictedCategory ?? null,
          aiConfidence: aiResult?.confidenceScore ?? null,
          aiSummary: aiResult?.adminSummary ?? null,
          aiVisualEvidence: aiResult?.visualEvidence ?? null,
          aiMissingInfo: aiResult?.missingInformation ?? [],
          aiSuggestedSeverity: aiResult?.suggestedSeverity ?? null,
          aiModelUsed: aiResult?.modelUsed ?? null,
          flaggedDuplicates,
        }),
      );
      for (const img of images) {
        fd.append('images', img.file);
      }

      const res = await apiFetch<{ complaint: ComplaintRecord }>('/api/complaints', {
        method: 'POST',
        formData: fd,
      });
      await Promise.all([refreshUnread(), refreshBootstrap()]);
      onNotify(`Report ${res.complaint.refCode} submitted successfully.`);
      onNavigate('track', res.complaint.refCode);
    } catch (err) {
      setStepError(err instanceof ApiError ? err.message : 'Unable to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#0B192C]">Report a civic issue</h1>
        <p className="mt-1 text-sm text-[#475569]">
          Attach evidence, pin the location, and review explainable AI triage before submitting.
        </p>
      </div>

      {/* Stepper */}
      <ol className="grid grid-cols-3 bg-white border border-[#E2E8F0] rounded-lg divide-x divide-[#E2E8F0]">
        {[
          { num: 1 as const, label: 'Evidence & details' },
          { num: 2 as const, label: 'Location & context' },
          { num: 3 as const, label: 'AI analysis & submit' },
        ].map((item) => {
          const active = step === item.num;
          const done = step > item.num;
          return (
            <li key={item.num}>
              <button
                type="button"
                onClick={() => {
                  if (item.num === 1) setStep(1);
                  else if (item.num === 2) goToStep2();
                  else if (item.num === 3 && step === 2) goToStep3(false);
                }}
                className={`w-full px-3 sm:px-4 py-3 text-left transition-colors ${
                  active ? 'bg-[#EFF6FF]' : 'hover:bg-[#F8FAFC]'
                }`}
                aria-current={active ? 'step' : undefined}
              >
                <span className="font-mono text-xs text-[#64748B] tabular-nums">
                  {done ? 'Done · ' : `0${item.num}. `}
                </span>
                <span
                  className={`text-xs sm:text-sm ${
                    active ? 'font-semibold text-[#1D4ED8]' : 'font-medium text-[#0F172A]'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {stepError && (
        <div role="alert" className="p-3.5 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
          {stepError}
        </div>
      )}

      {/* STEP 1: Evidence & Details */}
      {step === 1 && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 sm:p-8 space-y-6">
          <div>
            <label className="block text-sm font-semibold text-[#0B192C]">
              Photographs (up to 3, max 5 MB each)
            </label>
            <p className="mt-0.5 text-xs text-[#64748B]">
              JPEG, PNG, or WebP. Server validates file signatures. Adding a clear photo improves AI
              detection accuracy.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                capture="environment"
                onChange={handleFilesSelected}
                className="sr-only"
                id="report-image-input"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={images.length >= 3}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-[#0B192C] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                <span>{images.length === 0 ? 'Add photo or take picture' : 'Add another photo'}</span>
              </button>
              <span className="text-xs text-[#64748B] tabular-nums">{images.length} / 3 attached</span>
            </div>

            {images.length > 0 && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
                {images.map((img, idx) => (
                  <div key={img.id} className="space-y-1.5">
                    <div className="relative aspect-[4/3] rounded-md overflow-hidden border border-[#E2E8F0] bg-[#F1F5F9]">
                      <img
                        src={img.previewUrl}
                        alt={`Selected evidence ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => removeImage(img.id)}
                        aria-label={`Remove ${img.file.name}`}
                        className="absolute top-2 right-2 p-1 bg-[#0B192C]/85 text-white rounded hover:bg-[#0B192C]"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[11px] text-[#64748B] truncate tabular-nums">
                      {idx === 0 ? 'Primary · ' : ''}
                      {img.file.name} ({formatBytes(img.file.size)})
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-5 border-t border-[#E2E8F0]">
            <div>
              <label htmlFor="report-category" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Issue category
              </label>
              <select
                id="report-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as IssueCategory)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              >
                {ISSUE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="report-language" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Description language
              </label>
              <select
                id="report-language"
                value={originalLanguage}
                onChange={(e) => setOriginalLanguage(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="report-description" className="block text-xs font-medium text-[#0F172A] mb-1.5">
              Describe what you observed
            </label>
            <textarea
              id="report-description"
              rows={5}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Write in English, Hindi, Marathi, Tamil, Telugu, Kannada, or Bengali. Example: Deep pothole near the east gate crossing filled with rainwater since yesterday, two-wheelers are swerving."
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8] leading-relaxed"
            />
            <p className="mt-1 text-xs text-[#64748B]">
              The AI assistant can structure informal notes and translate Indian languages into a
              clear English summary while keeping your original text attached.
            </p>
          </div>

          <div>
            <label htmlFor="report-title" className="block text-xs font-medium text-[#0F172A] mb-1.5">
              Short headline (optional — AI can draft this for you)
            </label>
            <input
              id="report-title"
              type="text"
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Deep pothole beside South Gate clinic crossing"
              className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A] placeholder:text-[#94A3B8]"
            />
          </div>

          <div className="flex justify-end pt-4 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={goToStep2}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap"
            >
              <span>Continue to location</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* STEP 2: Location & Context */}
      {step === 2 && (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#0B192C]">Pin the issue location</h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Use GPS or click anywhere on the OpenStreetMap canvas to place the pin.
              </p>
            </div>
            <button
              type="button"
              onClick={handleUseGps}
              disabled={locating}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#0B192C] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
            >
              <LocateFixed className="w-4 h-4" />
              <span>{locating ? 'Locating...' : 'Use current GPS'}</span>
            </button>
          </div>

          {locationMessage && (
            <p className="text-xs text-[#334155] bg-[#F8FAFC] border border-[#E2E8F0] rounded-md px-3.5 py-2.5">
              {locationMessage}
            </p>
          )}

          <CivicMap
            pickerMode
            center={[latitude, longitude]}
            pickedCoords={{ latitude, longitude }}
            onPickCoords={(lat, lng) => {
              setLatitude(lat);
              setLongitude(lng);
            }}
            className="h-[320px] w-full"
          />

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="loc-lat" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Latitude
              </label>
              <input
                id="loc-lat"
                type="number"
                step="0.000001"
                value={latitude}
                onChange={(e) => setLatitude(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              />
            </div>
            <div>
              <label htmlFor="loc-lng" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Longitude
              </label>
              <input
                id="loc-lng"
                type="number"
                step="0.000001"
                value={longitude}
                onChange={(e) => setLongitude(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="loc-address" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Street address or building
              </label>
              <input
                id="loc-address"
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="e.g., South Gate Avenue, opposite Health Centre"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              />
            </div>
            <div>
              <label htmlFor="loc-ward" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Ward, block, or zone
              </label>
              <input
                id="loc-ward"
                type="text"
                required
                value={wardZone}
                onChange={(e) => setWardZone(e.target.value)}
                placeholder="e.g., Zone A — Academic South"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              />
            </div>
            <div>
              <label htmlFor="loc-landmark" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Nearby landmark (optional)
              </label>
              <input
                id="loc-landmark"
                type="text"
                value={landmark}
                onChange={(e) => setLandmark(e.target.value)}
                placeholder="e.g., Beside main cycle stand"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="loc-context" className="block text-xs font-medium text-[#0F172A] mb-1.5">
                Surrounding area context (used for transparent priority scoring)
              </label>
              <select
                id="loc-context"
                value={locationContext}
                onChange={(e) => setLocationContext(e.target.value as LocationContext)}
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
              >
                {LOCATION_CONTEXTS.map((ctx) => (
                  <option key={ctx} value={ctx}>
                    {LOCATION_CONTEXT_LABELS[ctx]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex items-start gap-3 pt-4 border-t border-[#E2E8F0] cursor-pointer">
            <input
              type="checkbox"
              checked={!shareExactPublicly}
              onChange={(e) => setShareExactPublicly(!e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8]"
            />
            <span className="text-xs text-[#334155] leading-relaxed">
              <strong className="font-medium text-[#0B192C]">
                Mask exact pin on the public map (~110 m radius).
              </strong>{' '}
              Authorized administrators and your assigned field officer will still receive the exact
              coordinates for repair dispatch. Your name and contact details are never shared with
              other citizens.
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-[#0F172A] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back</span>
            </button>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => goToStep3(false)}
                className="px-4 py-2.5 text-sm font-medium text-[#0B192C] hover:underline whitespace-nowrap"
              >
                Skip AI &amp; review manually
              </button>
              <button
                type="button"
                onClick={() => goToStep3(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap"
              >
                <span>Analyze with AI</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: Dedicated AI Analysis & Submission Review */}
      {step === 3 && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left column: Vision, Assistant, Duplicates */}
            <div className="lg:col-span-7 space-y-6">
              {/* AI Vision & Assistant */}
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#0B192C]">
                      AI vision &amp; report assistant
                    </h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Review and override any suggestion before submitting.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={runAiAnalysis}
                    disabled={analyzing}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0B192C] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] disabled:opacity-50 rounded-md whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                    <span>{analyzing ? 'Analyzing...' : aiResult ? 'Re-run analysis' : 'Run AI analysis'}</span>
                  </button>
                </div>

                {aiError && (
                  <div className="p-3.5 text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-md leading-relaxed">
                    {aiError}
                  </div>
                )}

                {analyzing && (
                  <div className="py-8 text-center text-sm text-[#475569]">
                    Inspecting {images.length > 0 ? 'photograph and description' : 'description'} with
                    Gemini...
                  </div>
                )}

                {!analyzing && !aiResult && !aiError && (
                  <p className="text-sm text-[#475569]">
                    AI analysis has not been run yet. Click <strong>Run AI analysis</strong> to
                    classify your report, translate or structure the text, and identify missing
                    details — or finalize your selections manually below.
                  </p>
                )}

                {!analyzing && aiResult && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-[#E2E8F0]">
                      <div>
                        <p className="text-xs text-[#64748B]">Predicted category</p>
                        <p className="text-base font-semibold text-[#0B192C]">
                          {CATEGORY_LABELS[aiResult.predictedCategory]}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-[#64748B]">Confidence</p>
                        <p className="font-mono text-base font-semibold text-[#1D4ED8] tabular-nums">
                          {Math.round(aiResult.confidenceScore * 100)}%
                        </p>
                      </div>
                    </div>

                    <div className="w-full h-1.5 bg-[#E2E8F0] rounded-xs overflow-hidden" aria-hidden="true">
                      <svg className="w-full h-full block" viewBox="0 0 100 6" preserveAspectRatio="none">
                        <rect
                          x="0"
                          y="0"
                          width={Math.round(aiResult.confidenceScore * 100)}
                          height="6"
                          fill="#1D4ED8"
                        />
                      </svg>
                    </div>

                    {aiResult.alternativeCategories.length > 0 && (
                      <p className="text-xs text-[#64748B]">
                        Other possibilities:{' '}
                        {aiResult.alternativeCategories
                          .map((a) => `${CATEGORY_SHORT_LABELS[a.category]} (${Math.round(a.score * 100)}%)`)
                          .join(' · ')}
                      </p>
                    )}

                    <div className="space-y-3 text-sm text-[#334155]">
                      <div>
                        <p className="text-xs font-medium text-[#0B192C]">Visual observation</p>
                        <p className="mt-0.5 leading-relaxed">{aiResult.visualEvidence}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-[#0B192C]">
                          Detected language: <span className="font-normal">{aiResult.detectedLanguage}</span>
                        </p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-[#0B192C]">Administrator triage summary</p>
                        <p className="mt-0.5 leading-relaxed">{aiResult.adminSummary}</p>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-[#0B192C]">Reasoning</p>
                        <p className="mt-0.5 text-xs text-[#475569] leading-relaxed">{aiResult.reasoning}</p>
                      </div>
                    </div>

                    {aiResult.missingInformation.length > 0 && (
                      <div className="pt-3 border-t border-[#E2E8F0]">
                        <p className="text-xs font-medium text-[#0B192C]">
                          Suggested details that help maintenance crews
                        </p>
                        <ul className="mt-1.5 space-y-1 text-xs text-[#475569] list-disc pl-5">
                          {aiResult.missingInformation.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="pt-3 border-t border-[#E2E8F0] space-y-2">
                      <p className="text-xs font-medium text-[#0B192C]">Structured rewrite</p>
                      <p className="text-sm font-medium text-[#0F172A]">{aiResult.suggestedTitle}</p>
                      <p className="text-xs text-[#475569] leading-relaxed">
                        {aiResult.structuredDescription}
                      </p>
                      <button
                        type="button"
                        onClick={applyAiSuggestion}
                        className="mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:underline"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Apply suggested title &amp; description</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Manual override & final text fields */}
                <div className="pt-5 border-t border-[#E2E8F0] space-y-4">
                  <h3 className="text-sm font-semibold text-[#0B192C]">
                    Final report details (manual override)
                  </h3>
                  <div>
                    <label htmlFor="final-title" className="block text-xs font-medium text-[#0F172A] mb-1">
                      Title
                    </label>
                    <input
                      id="final-title"
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder={aiResult?.suggestedTitle || 'Concise report title'}
                      className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                    />
                  </div>
                  <div>
                    <label htmlFor="final-desc" className="block text-xs font-medium text-[#0F172A] mb-1">
                      Description
                    </label>
                    <textarea
                      id="final-desc"
                      rows={4}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-[#CBD5E1] rounded-md text-[#0F172A]"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="final-cat" className="block text-xs font-medium text-[#0F172A] mb-1">
                        Category
                      </label>
                      <select
                        id="final-cat"
                        value={category}
                        onChange={(e) => setCategory(e.target.value as IssueCategory)}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                      >
                        {ISSUE_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {CATEGORY_SHORT_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="final-sev" className="block text-xs font-medium text-[#0F172A] mb-1">
                        Severity
                      </label>
                      <select
                        id="final-sev"
                        value={severity}
                        onChange={(e) => setSeverity(e.target.value as Severity)}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                      >
                        {SEVERITIES.map((s) => (
                          <option key={s} value={s}>
                            {SEVERITY_LABELS[s]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="final-risk" className="block text-xs font-medium text-[#0F172A] mb-1">
                        Public safety risk
                      </label>
                      <select
                        id="final-risk"
                        value={safetyRisk}
                        onChange={(e) => setSafetyRisk(e.target.value as SafetyRisk)}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-[#CBD5E1] rounded-md"
                      >
                        {SAFETY_RISKS.map((r) => (
                          <option key={r} value={r}>
                            {SAFETY_RISK_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </section>

              {/* Duplicate Detection */}
              <section className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[#0B192C]">
                      Potential duplicate check
                    </h2>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      {dupMethod === 'embedding_geo'
                        ? 'Compared with Gemini embeddings and Haversine distance (within 800 m).'
                        : 'Compares nearby open reports within 800 m.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => runDuplicateCheck(includeDemoDupes)}
                    disabled={checkingDupes}
                    className="px-3 py-1.5 text-xs font-medium text-[#0B192C] bg-[#F8FAFC] hover:bg-[#F1F5F9] border border-[#CBD5E1] disabled:opacity-50 rounded-md whitespace-nowrap"
                  >
                    {checkingDupes ? 'Checking...' : 'Check nearby'}
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#475569] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeDemoDupes}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setIncludeDemoDupes(next);
                      void runDuplicateCheck(next);
                    }}
                    className="h-3.5 w-3.5 rounded border-[#CBD5E1]"
                  />
                  <span>Also compare against sample pilot records (for testing)</span>
                </label>

                {dupWarning && (
                  <p className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-md px-3 py-2">
                    {dupWarning}
                  </p>
                )}

                {!checkingDupes && duplicates.length === 0 && (
                  <p className="text-sm text-[#475569]">
                    No closely matching open reports were found nearby.
                  </p>
                )}

                {duplicates.length > 0 && (
                  <ul className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
                    {duplicates.map((match) => (
                      <li key={match.complaintId} className="py-3.5 space-y-1.5">
                        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                          <span className="font-mono font-medium text-[#0B192C]">
                            {match.refCode}
                            {match.isDemo ? ' · Sample' : ''}
                          </span>
                          <span className="font-mono text-[#B45309] font-medium tabular-nums">
                            {Math.round(match.combinedScore * 100)}% match · {match.distanceMeters} m away
                          </span>
                        </div>
                        <p className="text-sm font-medium text-[#0F172A]">{match.title}</p>
                        <p className="text-xs text-[#64748B]">
                          {CATEGORY_SHORT_LABELS[match.category]} · {STATUS_LABELS[match.status]} ·{' '}
                          {match.wardZone} · Logged {formatDate(match.createdAt)}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                          {!match.isDemo ? (
                            <label className="inline-flex items-center gap-2 text-xs text-[#334155] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={flaggedDupIds.has(match.complaintId)}
                                onChange={(e) => {
                                  setFlaggedDupIds((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) next.add(match.complaintId);
                                    else next.delete(match.complaintId);
                                    return next;
                                  });
                                }}
                                className="h-3.5 w-3.5 rounded border-[#CBD5E1]"
                              />
                              <span>Flag as possibly related for admin review</span>
                            </label>
                          ) : (
                            <span className="text-xs text-[#64748B]">
                              Sample record — not linked to live submissions.
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => onNavigate('track', match.refCode)}
                            className="text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
                          >
                            Inspect existing report
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            {/* Right column: Transparent Priority + Location Summary */}
            <aside className="lg:col-span-5 space-y-6 lg:sticky lg:top-20">
              <div className="bg-white border border-[#E2E8F0] rounded-lg p-6">
                <PriorityBreakdownPanel breakdown={livePriority} />
              </div>

              <div className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-2 text-xs text-[#475569]">
                <h3 className="text-sm font-semibold text-[#0B192C]">Submission summary</h3>
                <p>
                  <span className="text-[#64748B]">Address:</span> {address}
                </p>
                {landmark && (
                  <p>
                    <span className="text-[#64748B]">Landmark:</span> {landmark}
                  </p>
                )}
                <p>
                  <span className="text-[#64748B]">Ward / Zone:</span> {wardZone}
                </p>
                <p className="font-mono tabular-nums">
                  <span className="font-sans text-[#64748B]">Coordinates:</span>{' '}
                  {latitude.toFixed(5)}, {longitude.toFixed(5)}
                </p>
                <p>
                  <span className="text-[#64748B]">Public visibility:</span>{' '}
                  {shareExactPublicly ? 'Exact pin visible on public map' : 'Approximate (~110 m) on public map'}
                </p>
                <p className="tabular-nums">
                  <span className="text-[#64748B]">Photographs attached:</span> {images.length}
                </p>
              </div>
            </aside>
          </div>

          <div className="bg-white border border-[#E2E8F0] rounded-lg p-4 sm:px-6 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-[#0F172A] border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to location</span>
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting}
              className="px-6 py-2.5 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
            >
              {submitting ? 'Submitting report...' : 'Submit Civic Report'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
