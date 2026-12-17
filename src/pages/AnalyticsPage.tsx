import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { CATEGORY_SHORT_LABELS } from '../shared/types.ts';
import type { AnalyticsSummary, DataScope } from '../shared/types.ts';
import { ApiError, apiRequest, downloadWithAuth } from '../lib/api.ts';
import { formatDurationHours, formatPercent, priorityHex } from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';

interface AnalyticsPageProps {
  onNotify: (message: string) => void;
}

export function AnalyticsPage({ onNotify }: AnalyticsPageProps) {
  const { user, token, bootstrap } = useAuth();
  const [scope, setScope] = useState<DataScope>('live');
  const [scopeInit, setScopeInit] = useState(false);
  const [data, setData] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    if (!bootstrap || scopeInit) return;
    if (bootstrap.counts.live === 0 && bootstrap.counts.demo > 0) {
      setScope('demo');
    }
    setScopeInit(true);
  }, [bootstrap, scopeInit]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const url = isAdmin
      ? `/api/analytics?scope=${scope}`
      : `/api/analytics/public?scope=${scope}`;
    apiRequest<{ analytics?: AnalyticsSummary } & AnalyticsSummary>(url, { token })
      .then((res) => {
        if (!active) return;
        setData(res.analytics ?? res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load analytics.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [scope, isAdmin, token]);

  const handleExport = async (format: 'csv' | 'json') => {
    setExporting(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await downloadWithAuth(
        `/api/analytics/export?scope=${scope}&format=${format}`,
        `civicpulse-${scope}-${stamp}.${format}`,
        token,
      );
      onNotify(`Exported ${format.toUpperCase()} report (${scope}).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0B192C]">Analytics &amp; pilot reporting</h1>
          <p className="mt-1 text-sm text-[#475569]">
            All figures are aggregated directly from stored database records. Demonstration pilot
            data is strictly separated from live submissions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center p-1 bg-[#E8EEF5] rounded-md" role="group" aria-label="Dataset scope">
            {(
              [
                { id: 'live', label: `Live (${bootstrap?.counts.live ?? 0})` },
                { id: 'demo', label: `Sample (${bootstrap?.counts.demo ?? 0})` },
                { id: 'all', label: 'Combined' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setScope(item.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap tabular-nums ${
                  scope === item.id
                    ? 'bg-white text-[#0B192C] shadow-xs'
                    : 'text-[#475569] hover:text-[#0B192C]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {isAdmin && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExport('csv')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0B192C] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExport('json')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#0B192C] bg-white border border-[#CBD5E1] hover:bg-[#F8FAFC] rounded-md whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export JSON</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {scope !== 'live' && (
        <p className="text-xs text-[#92400E] bg-[#FFFBEB] border border-[#FDE68A] rounded-md px-4 py-2.5">
          {scope === 'demo'
            ? 'Viewing sample pilot demonstration records only. These figures are illustrative and do not represent live municipal or community reports.'
            : 'Viewing combined live and sample pilot records.'}
        </p>
      )}

      {error && (
        <div role="alert" className="p-3.5 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
          {error}
        </div>
      )}

      {/* 6 Pilot KPIs */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-[#0B192C]">Key pilot measurements</h2>
        <div className="grid grid-cols-2 lg:grid-cols-6 bg-white border border-[#E2E8F0] rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
          {[
            {
              label: 'Time to acknowledge',
              value: loading ? '—' : formatDurationHours(data?.pilotMetrics.avgAckHours),
            },
            {
              label: 'Time to resolve',
              value: loading ? '—' : formatDurationHours(data?.pilotMetrics.avgResolveHours),
            },
            {
              label: 'Verified closures',
              value: loading ? '—' : formatPercent(data?.pilotMetrics.verifiedClosureRate),
            },
            {
              label: 'Duplicate frequency',
              value: loading ? '—' : formatPercent(data?.pilotMetrics.duplicateFrequencyRate),
            },
            {
              label: 'Citizen satisfaction',
              value:
                loading
                  ? '—'
                  : data?.pilotMetrics.avgSatisfactionRating !== null &&
                      data?.pilotMetrics.avgSatisfactionRating !== undefined
                    ? `${data.pilotMetrics.avgSatisfactionRating} / 5 (${data.pilotMetrics.feedbackCount})`
                    : 'No data yet',
            },
            {
              label: 'Repeat issue rate',
              value: loading ? '—' : formatPercent(data?.pilotMetrics.repeatIssueRate),
            },
          ].map((metric) => (
            <div key={metric.label} className="p-4">
              <p className="text-xs text-[#64748B]">{metric.label}</p>
              <p className="mt-1.5 font-display text-lg font-bold text-[#0B192C] tabular-nums">
                {metric.value}
              </p>
            </div>
          ))}
        </div>
      </section>

      {data && data.counts.total === 0 ? (
        <div className="bg-white border border-[#E2E8F0] rounded-lg p-12 text-center">
          <h3 className="text-base font-semibold text-[#0B192C]">No records in this scope yet</h3>
          <p className="mt-1.5 text-sm text-[#64748B] max-w-md mx-auto">
            Charts populate automatically once reports are logged. Switch to <strong>Sample</strong>{' '}
            to preview the analytics workspace using the labeled demonstration dataset.
          </p>
        </div>
      ) : (
        data && (
          <>
            {/* Charts Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#0B192C]">Category distribution</h3>
                  <p className="text-xs text-[#64748B]">Total vs currently open reports per category</p>
                </div>
                <div className="h-[290px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.byCategory.map((c) => ({
                        name: CATEGORY_SHORT_LABELS[c.category],
                        Total: c.count,
                        Open: c.openCount,
                      }))}
                      margin={{ top: 8, right: 12, left: -16, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                      <Tooltip />
                      <Bar dataKey="Total" fill="#0B192C" radius={[3, 3, 0, 0]} />
                      <Bar dataKey="Open" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#0B192C]">Priority distribution</h3>
                  <p className="text-xs text-[#64748B]">
                    Composite triage bands across {data.counts.total} report(s)
                  </p>
                </div>
                <div className="h-[290px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={data.byPriority}
                      layout="vertical"
                      margin={{ top: 8, right: 20, left: 20, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                      <YAxis type="category" dataKey="label" width={120} tick={{ fontSize: 11, fill: '#334155' }} />
                      <Tooltip />
                      <Bar dataKey="count" name="Reports" radius={[0, 3, 3, 0]}>
                        {data.byPriority.map((entry) => (
                          <Cell key={entry.band} fill={priorityHex(entry.band)} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="lg:col-span-12 bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-[#0B192C]">
                    14-day submission vs resolution trend
                  </h3>
                  <p className="text-xs text-[#64748B]">Daily counts by UTC date</p>
                </div>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={data.dailyTrend.map((d) => ({
                        date: d.date.slice(5),
                        Submitted: d.submitted,
                        Resolved: d.resolved,
                      }))}
                      margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#475569' }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#475569' }} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="Submitted"
                        stroke="#1D4ED8"
                        fill="#DBEAFE"
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="Resolved"
                        stroke="#15803D"
                        fill="#DCFCE7"
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>

            {/* Ward Hotspots & Department Workload */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <section className={`${isAdmin && data.departmentWorkload ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white border border-[#E2E8F0] rounded-lg overflow-hidden`}>
                <div className="px-5 py-4 border-b border-[#E2E8F0]">
                  <h3 className="text-sm font-semibold text-[#0B192C]">Ward &amp; zone hotspots</h3>
                  <p className="text-xs text-[#64748B]">Ranked by currently open reports</p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                        <th className="py-2.5 px-4">Ward / Zone</th>
                        <th className="py-2.5 px-4 text-right">Total</th>
                        <th className="py-2.5 px-4 text-right">Open</th>
                        <th className="py-2.5 px-4 text-right">High / Urgent</th>
                        <th className="py-2.5 px-4">Primary category</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {data.wardHotspots.map((w) => (
                        <tr key={w.wardZone}>
                          <td className="py-2.5 px-4 font-medium text-[#0B192C]">{w.wardZone}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">{w.total}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#1D4ED8]">
                            {w.open}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#B91C1C]">
                            {w.highPriority}
                          </td>
                          <td className="py-2.5 px-4 text-[#475569]">
                            {CATEGORY_SHORT_LABELS[w.topCategory]}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {isAdmin && data.departmentWorkload && (
                <section className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <div className="px-5 py-4 border-b border-[#E2E8F0]">
                    <h3 className="text-sm font-semibold text-[#0B192C]">Department workload</h3>
                    <p className="text-xs text-[#64748B]">Open backlog and average resolution time</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                          <th className="py-2.5 px-4">Department</th>
                          <th className="py-2.5 px-4 text-right">Open</th>
                          <th className="py-2.5 px-4 text-right">Resolved</th>
                          <th className="py-2.5 px-4 text-right">Avg resolve</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {data.departmentWorkload.map((d) => (
                          <tr key={d.departmentId}>
                            <td className="py-2.5 px-4 font-medium text-[#0B192C]">{d.name}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums">{d.assignedOpen}</td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#15803D]">
                              {d.resolved}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#475569]">
                              {formatDurationHours(d.avgResolveHours)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          </>
        )
      )}

      {/* Integration-Ready REST API Reference */}
      <section className="bg-white border border-[#E2E8F0] rounded-lg p-6 space-y-3">
        <h3 className="text-sm font-semibold text-[#0B192C]">Integration-ready REST endpoints</h3>
        <p className="text-xs text-[#475569]">
          When authorized by a campus or municipality, external ticketing or GIS systems can connect
          via standard JSON endpoints using Bearer authentication.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono border-collapse">
            <tbody className="divide-y divide-[#E2E8F0] text-[#334155]">
              {[
                ['GET', '/api/complaints/public?scope=live', 'Anonymized map pins (no reporter PII)'],
                ['GET', '/api/complaints/track/:refCode', 'Status timeline & non-PII complaint detail'],
                ['POST', '/api/complaints', 'Authenticated report intake (JSON or multipart)'],
                ['POST', '/api/ai/analyze', 'Server-side Gemini vision & structured assistant'],
                ['POST', '/api/ai/check-duplicates', 'Semantic embedding + Haversine duplicate scan'],
                ['GET', '/api/analytics?scope=live', 'Admin pilot KPIs, trends, and hotspots'],
                ['GET', '/api/analytics/export?format=csv|json', 'Admin export (formula-safe CSV)'],
              ].map(([method, endpoint, desc]) => (
                <tr key={endpoint}>
                  <td className="py-2 pr-4 font-medium text-[#1D4ED8] whitespace-nowrap">{method}</td>
                  <td className="py-2 pr-4 text-[#0B192C] whitespace-nowrap">{endpoint}</td>
                  <td className="py-2 font-sans text-[#64748B]">{desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
