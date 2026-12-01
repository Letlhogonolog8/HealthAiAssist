/**
 * What a model's pre-analysis says, in words it is entitled to use.
 *
 * Stored results read "Melanoma/Skin Cancer detected - high risk" and "Lung
 * Cancer detected - high risk". An image classifier produces a probability and
 * a threshold decision; "cancer detected" is a diagnosis it cannot make, and a
 * radiologist reading a queue (or a patient reading their record) should never
 * be shown one as though the model had. Audit 2026-09-20, A5.
 *
 * Derived from the structured fields the analysis records (the boolean call
 * and the triage level), never from the prose, so it also corrects rows written
 * before the wording changed.
 */
export interface PreAnalysisFields {
  predictedPositive?: boolean | null;
  triageLevel?: string | null;
  status?: string | null;
}

export function preAnalysisLabel(scan: PreAnalysisFields): string {
  if (scan.status === 'pending_manual_review' || scan.predictedPositive == null) {
    return 'No automated analysis';
  }
  if (String(scan.triageLevel ?? '').toLowerCase() === 'medium') {
    return 'Indeterminate: model uncertain';
  }
  return scan.predictedPositive ? 'Flagged for priority review' : 'Not flagged by the model';
}

/**
 * A scan as a patient may see it: reviewed results only.
 *
 * The model's call, confidence and triage level are decision support for a
 * clinician. A patient was shown them directly — the upload screen rendered a
 * "Cancer Type Assessment" reading "Melanoma/Skin Cancer Cancer" the moment the
 * model finished, before anyone had looked — which is the AI result reaching
 * the person it is about with no clinician in the loop.
 *
 * Until a clinician signs off, the patient sees that it is awaiting review.
 * Afterwards they see what the clinician wrote. The model's own outputs are
 * never in this view; they remain on the clinical side of the record.
 */
export function patientScanView(scan: any) {
  const reviewed = scan.status === 'completed' && !!scan.reviewedAt;
  return {
    id: scan.id,
    patientId: scan.patientId,
    scanType: scan.scanType,
    status: reviewed ? 'completed' : 'awaiting_review',
    createdAt: scan.createdAt,
    reviewedAt: reviewed ? scan.reviewedAt : null,
    hasImage: Boolean(scan.imagePath),
    result: reviewed ? 'Reviewed by your clinician' : 'Awaiting clinician review',
    findings: reviewed ? (scan.findings || null) : null,
    recommendations: reviewed ? (scan.recommendations || null) : null,
    awaitingClinicianReview: !reviewed,
  };
}
