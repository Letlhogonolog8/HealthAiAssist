/**
 * One patient's record in order: scans, their reviews, and appointments.
 *
 * A doctor opening "Records" from the patient list was taken to their own
 * reports page, which is not about the patient they clicked. This puts what
 * the platform holds on one patient on one screen, newest first, with the
 * model's pre-analysis always shown beside the clinician's assessment of it.
 */
import { useQuery } from '@tanstack/react-query';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Calendar, CheckCircle2, Clock, FileText, Upload } from 'lucide-react';
import { EmptyState } from './portal/stat-tile';

interface ScanEntry {
  id: number;
  type: string;
  date: string | null;
  status: 'completed' | 'pending';
  preAnalysis: string;
  modelVersion: string | null;
  reviewedAt: string | null;
  findings: string | null;
  recommendations: string | null;
  aiAgreement: 'agree' | 'disagree' | 'no_ai_result' | null;
  aiDisagreementReason: string | null;
  clinicianTriageLevel: string | null;
}

interface AppointmentEntry {
  id: number;
  appointmentDate?: string | null;
  date?: string | null;
  appointmentTime?: string | null;
  time?: string | null;
  type?: string | null;
  status?: string | null;
  reason?: string | null;
}

type Event =
  | { kind: 'scan'; at: number; scan: ScanEntry }
  | { kind: 'review'; at: number; scan: ScanEntry }
  | { kind: 'appointment'; at: number; appt: AppointmentEntry };

const SCAN_NAME: Record<string, string> = { skin: 'Skin lesion', lung: 'Chest imaging', lung_nodule: 'Lung nodule (CT)' };
const when = (t: number) =>
  Number.isNaN(t) ? 'Date not recorded' : new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

async function getJson<T>(url: string, label: string): Promise<T> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`${label} could not be loaded (${res.status})`);
  return res.json();
}

export default function PatientTimeline({
  patient,
  onClose,
}: {
  patient: { id: number; name: string } | null;
  onClose: () => void;
}) {
  const scans = useQuery<ScanEntry[]>({
    queryKey: ['/api/patient/scans', patient?.id],
    queryFn: () => getJson(`/api/patient/scans/${patient!.id}`, 'Scans'),
    enabled: !!patient,
  });
  const appts = useQuery<AppointmentEntry[]>({
    queryKey: ['/api/patient/appointments', patient?.id],
    queryFn: () => getJson(`/api/patient/appointments/${patient!.id}`, 'Appointments'),
    enabled: !!patient,
  });

  const events: Event[] = [];
  for (const s of scans.data ?? []) {
    events.push({ kind: 'scan', at: new Date(s.date ?? NaN).getTime(), scan: s });
    if (s.status === 'completed' && s.reviewedAt) events.push({ kind: 'review', at: new Date(s.reviewedAt).getTime(), scan: s });
  }
  for (const a of appts.data ?? []) {
    events.push({ kind: 'appointment', at: new Date(a.appointmentDate ?? a.date ?? NaN).getTime(), appt: a });
  }
  events.sort((x, y) => (Number.isNaN(y.at) ? -1 : y.at) - (Number.isNaN(x.at) ? -1 : x.at));

  const failed = [scans.isError && 'scans', appts.isError && 'appointments'].filter(Boolean);

  return (
    <Sheet open={!!patient} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{patient?.name}</SheetTitle>
          <p className="text-sm text-muted-foreground">Scans, reviews and appointments, newest first.</p>
        </SheetHeader>

        {failed.length > 0 && (
          <div role="alert" className="mt-4 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
            The patient’s {failed.join(' and ')} could not be loaded. What is shown below is incomplete; a gap is not an empty record.
          </div>
        )}

        {scans.isLoading || appts.isLoading ? (
          <div className="mt-6 space-y-3">
            {[0, 1, 2].map((i) => <div key={i} className="h-16 animate-pulse rounded-lg bg-muted" />)}
          </div>
        ) : events.length === 0 && failed.length === 0 ? (
          <EmptyState icon={FileText} title="Nothing on record yet">
            Scans and appointments for this patient will appear here.
          </EmptyState>
        ) : (
          <ol className="relative mt-6 space-y-5 border-l border-border pl-6">
            {events.map((e, i) => {
              const Icon = e.kind === 'scan' ? Upload : e.kind === 'review' ? CheckCircle2 : Calendar;
              return (
                <li key={`${e.kind}-${i}`} className="relative">
                  <span className="absolute -left-[33px] grid h-5 w-5 place-items-center rounded-full border border-border bg-card">
                    <Icon className="h-3 w-3 text-muted-foreground" />
                  </span>
                  <p className="text-xs text-muted-foreground">{when(e.at)}</p>

                  {e.kind === 'scan' && (
                    <div className="mt-1">
                      <p className="text-sm font-medium text-foreground">
                        {SCAN_NAME[e.scan.type] ?? e.scan.type} uploaded
                        {e.scan.status !== 'completed' && (
                          <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
                            <Clock className="h-3 w-3" /> Awaiting review
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        Pre-analysis: {e.scan.preAnalysis}
                        {e.scan.modelVersion && <span className="ml-1 text-xs">({e.scan.modelVersion})</span>}
                      </p>
                    </div>
                  )}

                  {e.kind === 'review' && (
                    <div className="mt-1 space-y-1.5">
                      <p className="text-sm font-medium text-foreground">
                        {SCAN_NAME[e.scan.type] ?? e.scan.type} reviewed
                        {e.scan.aiAgreement === 'agree' && <span className="ml-2 text-xs font-normal text-muted-foreground">· agreed with model</span>}
                        {e.scan.aiAgreement === 'disagree' && (
                          <span className="ml-2 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-normal text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200">
                            Disagreed with model
                          </span>
                        )}
                      </p>
                      {e.scan.aiDisagreementReason && (
                        <p className="text-xs text-muted-foreground">Reason: {e.scan.aiDisagreementReason}</p>
                      )}
                      {e.scan.findings && <p className="text-sm text-foreground">{e.scan.findings}</p>}
                      {e.scan.recommendations && (
                        <p className="text-sm text-muted-foreground">Recommendation: {e.scan.recommendations}</p>
                      )}
                    </div>
                  )}

                  {e.kind === 'appointment' && (
                    <div className="mt-1">
                      <p className="text-sm font-medium text-foreground">
                        {e.appt.type || 'Appointment'}
                        {e.appt.status && <span className="ml-2 text-xs font-normal capitalize text-muted-foreground">· {e.appt.status}</span>}
                      </p>
                      {e.appt.reason && <p className="mt-0.5 text-sm text-muted-foreground">{e.appt.reason}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </SheetContent>
    </Sheet>
  );
}
