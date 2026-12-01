/**
 * A patient's own scans, as they may see them.
 *
 * Replaces the results section of PatientPortalFinal, which had grown into a
 * clinical dashboard pointed at a patient: a "Risk Distribution" panel counting
 * Low / Medium / High risk, a confidence box on every card, a search "by
 * patient name" over a list that only ever holds one patient, and filters by
 * risk level. Since 2026-12-01 the server sends a patient no model output at
 * all (server/pre-analysis-label.ts, patientScanView), so most of that had
 * nothing true left to show.
 *
 * What a patient needs: which scans they have, whether a clinician has looked
 * at each one, and once they have, what the clinician wrote.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Calendar, CheckCircle2, Clock, FileText, Image as ImageIcon, MessageSquare, Upload } from 'lucide-react';
import { EmptyState } from './portal/stat-tile';

interface PatientScan {
  id: number;
  scanType: string;
  status: 'completed' | 'awaiting_review';
  createdAt: string | null;
  reviewedAt: string | null;
  hasImage: boolean;
  findings: string | null;
  recommendations: string | null;
  awaitingClinicianReview: boolean;
}

const SCAN_NAME: Record<string, string> = {
  skin: 'Skin lesion',
  lung: 'Chest imaging',
  lung_nodule: 'Lung nodule (CT)',
};

const fmtDate = (iso: string | null) => {
  if (!iso) return 'Date not recorded';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'Date not recorded' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

export default function PatientResults({ onNavigate }: { onNavigate?: (section: string) => void }) {
  const [viewing, setViewing] = useState<PatientScan | null>(null);
  const { data, isLoading, isError, refetch } = useQuery<PatientScan[]>({
    queryKey: ['/api/scans'],
    queryFn: async () => {
      const res = await fetch('/api/scans', { credentials: 'include' });
      if (!res.ok) throw new Error(`Your scans could not be loaded (${res.status})`);
      return res.json();
    },
  });

  const scans = [...(data ?? [])].sort(
    (a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime()
  );
  const awaiting = scans.filter((s) => s.awaitingClinicianReview).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <Button variant="outline" size="sm" onClick={() => { window.location.href = '/chat'; }}>
          <MessageSquare className="mr-2 h-4 w-4" /> Message my care team
        </Button>
        <Button variant="outline" size="sm" onClick={() => onNavigate?.('appointments')}>
          <Calendar className="mr-2 h-4 w-4" /> Book an appointment
        </Button>
        {!isLoading && !isError && scans.length > 0 && (
          <p className="ml-auto text-sm text-muted-foreground">
            {scans.length} scan{scans.length === 1 ? '' : 's'} · {awaiting} awaiting review · {scans.length - awaiting} reviewed
          </p>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-xl border border-border bg-card" />)}
        </div>
      ) : isError ? (
        <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-5 text-sm text-amber-900 dark:text-amber-200">
          Your scans could not be loaded just now. This is a connection problem, not an empty record.
          <Button variant="outline" size="sm" className="ml-3" onClick={() => refetch()}>Try again</Button>
        </div>
      ) : scans.length === 0 ? (
        <section className="rounded-xl border border-border bg-card">
          <EmptyState icon={FileText} title="No scans yet">
            When you upload a scan it appears here, with your clinician’s review once it is done.
          </EmptyState>
          <div className="flex justify-center pb-8">
            <Button onClick={() => onNavigate?.('scan')}>
              <Upload className="mr-2 h-4 w-4" /> Upload a scan
            </Button>
          </div>
        </section>
      ) : (
        <ul className="space-y-3">
          {scans.map((scan) => (
            <li key={scan.id} className="rounded-xl border border-border bg-card p-5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-medium text-foreground">{SCAN_NAME[scan.scanType] ?? scan.scanType}</h3>
                    {scan.awaitingClinicianReview ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                        <Clock className="h-3 w-3" /> Awaiting clinician review
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs text-foreground">
                        <CheckCircle2 className="h-3 w-3 text-primary" /> Reviewed {fmtDate(scan.reviewedAt)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Uploaded {fmtDate(scan.createdAt)} · reference #{String(scan.id).padStart(4, '0')}
                  </p>
                </div>
                {scan.hasImage && (
                  <Button variant="outline" size="sm" onClick={() => setViewing(scan)}>
                    <ImageIcon className="mr-2 h-4 w-4" /> View image
                  </Button>
                )}
              </div>

              {scan.awaitingClinicianReview ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  A clinician has not reviewed this scan yet. You will be notified when they have, and
                  their findings will appear here.
                </p>
              ) : (
                <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg bg-muted/60 p-3">
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Clinician’s findings</dt>
                    <dd className="mt-1 text-sm text-foreground">{scan.findings ?? 'No findings were written.'}</dd>
                  </div>
                  <div className="rounded-lg bg-muted/60 p-3">
                    <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Recommendation</dt>
                    <dd className="mt-1 text-sm text-foreground">{scan.recommendations ?? 'No recommendation was written.'}</dd>
                  </div>
                </dl>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">
        HealthAI is a research prototype. Your care team will contact you about anything that needs
        follow-up. If something worries you, message them or book an appointment.
      </p>

      <Dialog open={!!viewing} onOpenChange={(open) => { if (!open) setViewing(null); }}>
        <DialogContent aria-describedby={undefined} className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{viewing ? `${SCAN_NAME[viewing.scanType] ?? viewing.scanType} · ${fmtDate(viewing.createdAt)}` : ''}</DialogTitle>
          </DialogHeader>
          {viewing && (
            <img
              src={`/api/scans/${viewing.id}/image`}
              alt={`Your ${SCAN_NAME[viewing.scanType] ?? viewing.scanType} image`}
              className="max-h-[70vh] w-full rounded-lg bg-black object-contain"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
