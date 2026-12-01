/**
 * Reports on the scans of the patients in this doctor's care.
 *
 * What this replaced:
 *   - An "Approve" button on every pending scan that marked it completed with
 *     no findings and no reviewer, taking it out of the radiology queue unread
 *     (the route is gone; see server/routes.ts).
 *   - A list cut at three rows, with a "View All" button that did nothing.
 *   - The model's stored sentence shown as the "findings".
 *   - A list that only ever held scans whose doctor_id was this doctor, which
 *     almost nothing writes, so it was nearly always empty.
 *
 * The doctor reads here; the radiologist signs off in the reading queue.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { CheckCircle2, Clock, FileText, RefreshCw } from 'lucide-react';
import { EmptyState } from './portal/stat-tile';
import PatientTimeline from './patient-timeline';

interface ReportRow {
  id: number;
  patientId: number;
  patientName: string | null;
  scanType: string | null;
  submittedAt: string | null;
  status: 'completed' | 'pending';
  priority: 'urgent' | 'high' | 'medium' | 'low';
  preAnalysis: string;
  modelVersion: string | null;
  reviewedAt: string | null;
  radiologist: string | null;
  findings: string | null;
  recommendations: string | null;
  aiAgreement: 'agree' | 'disagree' | 'no_ai_result' | null;
  aiDisagreementReason: string | null;
  clinicianTriageLevel: string | null;
}

const SCAN_NAME: Record<string, string> = { skin: 'Skin lesion', lung: 'Chest imaging', lung_nodule: 'Lung nodule (CT)' };
const PRIORITY_LABEL: Record<string, string> = { urgent: 'Urgent', high: 'Priority', medium: 'Indeterminate', low: 'Routine' };
const PRIORITY_CLASS: Record<string, string> = {
  urgent: 'bg-rose-600 text-white border-rose-600',
  high: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800/60',
  medium: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800/60',
  low: 'bg-muted text-muted-foreground border-border',
};
const fmt = (iso: string | null) => {
  if (!iso) return 'Date not recorded';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Date not recorded' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export default function DoctorReports(_props: { user?: any }) {
  const [filter, setFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [timelineFor, setTimelineFor] = useState<{ id: number; name: string } | null>(null);
  const { data, isLoading, isError, refetch, isFetching } = useQuery<ReportRow[]>({
    queryKey: ['/api/doctor/reports'],
    queryFn: async () => {
      const res = await fetch('/api/doctor/reports', { credentials: 'include' });
      if (!res.ok) throw new Error(`Reports could not be loaded (${res.status})`);
      return res.json();
    },
    refetchInterval: 30000,
  });

  const rows = (data ?? []).filter((r) => filter === 'all' || r.status === filter);
  const pending = (data ?? []).filter((r) => r.status === 'pending').length;
  const done = (data ?? []).length - pending;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {([
          ['all', `All (${data?.length ?? 0})`],
          ['pending', `With radiology (${pending})`],
          ['completed', `Reported (${done})`],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${
              filter === value ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-card text-muted-foreground hover:bg-muted'
            }`}
          >
            {label}
          </button>
        ))}
        <Button variant="outline" size="sm" className="ml-auto" onClick={() => refetch()} disabled={isFetching} aria-label="Refresh reports">
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl border border-border bg-card" />)}</div>
      ) : isError ? (
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-5 text-sm text-amber-900 dark:text-amber-200">
          Reports could not be loaded. An empty list here would not mean there are none.
        </div>
      ) : rows.length === 0 ? (
        <section className="rounded-xl border border-border bg-card">
          <EmptyState icon={FileText} title={data?.length ? 'Nothing in this view' : 'No reports yet'}>
            {data?.length
              ? 'Choose another filter above.'
              : 'Scans for the patients in your care appear here, first while radiology reads them and then with the report.'}
          </EmptyState>
        </section>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium text-foreground">{r.patientName ?? `Patient ${r.patientId}`}</h3>
                    <span className="text-sm text-muted-foreground">{SCAN_NAME[r.scanType ?? ''] ?? r.scanType}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${PRIORITY_CLASS[r.priority]}`}>
                      {PRIORITY_LABEL[r.priority]}
                    </span>
                    {r.status === 'pending' ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        <Clock className="h-3 w-3" /> With radiology
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs text-foreground">
                        <CheckCircle2 className="h-3 w-3 text-primary" /> Reported {fmt(r.reviewedAt)}{r.radiologist ? ` by ${r.radiologist}` : ''}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Uploaded {fmt(r.submittedAt)} · Pre-analysis: {r.preAnalysis}
                    {r.modelVersion && <span className="ml-1 text-xs">({r.modelVersion})</span>}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={() => setTimelineFor({ id: r.patientId, name: r.patientName ?? `Patient ${r.patientId}` })}>
                  Timeline
                </Button>
              </div>

              {r.status === 'completed' && (
                <div className="mt-4 space-y-2">
                  {r.aiAgreement === 'disagree' && (
                    <p className="text-xs">
                      <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200">
                        Radiologist disagreed with the model
                      </span>
                      {r.aiDisagreementReason && <span className="ml-2 text-muted-foreground">{r.aiDisagreementReason}</span>}
                    </p>
                  )}
                  <dl className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg bg-muted/60 p-3">
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Findings</dt>
                      <dd className="mt-1 text-sm text-foreground">{r.findings ?? 'No findings were written.'}</dd>
                    </div>
                    <div className="rounded-lg bg-muted/60 p-3">
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Recommendation</dt>
                      <dd className="mt-1 text-sm text-foreground">{r.recommendations ?? 'No recommendation was written.'}</dd>
                    </div>
                  </dl>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <PatientTimeline patient={timelineFor} onClose={() => setTimelineFor(null)} />
    </div>
  );
}
