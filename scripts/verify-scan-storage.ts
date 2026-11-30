/**
 * End-to-end check of the scan-image bucket, before anything depends on it.
 *
 *   npm run verify:scan-storage
 *
 * The server's start-up check (isScanObjectStoreAvailable) only confirms the
 * credentials parse. A wrong bucket name or a missing IAM grant passes it and
 * fails at the first real patient's upload. This exercises every operation the
 * application performs, on a throwaway object that holds no patient data:
 *
 *   1. credentials parse into a client
 *   2. upload            — needs storage.objects.create
 *   3. signed-URL read   — needs storage.objects.get (how clinicians view scans)
 *   4. NOT public        — an unauthenticated read must be refused
 *   5. delete            — needs storage.objects.delete (how erasure works)
 *   6. gone              — the object no longer reads back
 *
 * Reads GOOGLE_CLOUD_* from .env. Never prints the key or a signed URL.
 */
import '../server/load-env';
import {
  isScanObjectStoreAvailable,
  uploadToGoogleCloudStorage,
  getSignedScanUrl,
  deleteScanObject,
} from '../server/google-cloud-service';

let failed = 0;
function report(ok: boolean, step: string, detail = ''): void {
  if (!ok) failed += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<number> {
  console.log('\nScan storage check\n');

  const bucket = process.env.GOOGLE_CLOUD_SCAN_BUCKET;
  const missing = [
    'GOOGLE_CLOUD_PROJECT_ID',
    'GOOGLE_CLOUD_CLIENT_EMAIL',
    'GOOGLE_CLOUD_PRIVATE_KEY',
    'GOOGLE_CLOUD_SCAN_BUCKET',
  ].filter((k) => !process.env[k]);
  if (missing.length > 0) {
    console.error(`  Not configured. Missing from .env: ${missing.join(', ')}\n`);
    return 1;
  }

  report(isScanObjectStoreAvailable(), '1. credentials parse',
    isScanObjectStoreAvailable() ? '' : 'private key is not PEM, or a variable is wrong');
  if (failed) return 1;

  const name = `_healthcheck/verify-${Date.now()}.txt`;
  const payload = Buffer.from(`HealthAI storage check ${new Date().toISOString()}\n`);
  let uri = '';
  try {
    uri = await uploadToGoogleCloudStorage(payload, name, 'text/plain', bucket);
    report(true, '2. upload', uri);
  } catch (e: any) {
    report(false, '2. upload', 'grant "Storage Object User" on the bucket to the service account');
    return 1;
  }

  try {
    const url = await getSignedScanUrl(uri, 2);
    const res = await fetch(url);
    const body = Buffer.from(await res.arrayBuffer());
    report(res.status === 200 && body.equals(payload), '3. signed-URL read',
      res.status === 200 ? 'content matches' : `HTTP ${res.status}`);
  } catch (e: any) {
    report(false, '3. signed-URL read', e?.message ?? 'failed');
  }

  try {
    const publicUrl = `https://storage.googleapis.com/${bucket}/${name}`;
    const res = await fetch(publicUrl);
    report(res.status === 401 || res.status === 403, '4. NOT publicly readable',
      res.status === 200
        ? 'THE BUCKET IS PUBLIC — enforce public access prevention now'
        : `unauthenticated read refused with HTTP ${res.status}`);
  } catch (e: any) {
    report(false, '4. NOT publicly readable', e?.message ?? 'check failed');
  }

  const del = await deleteScanObject(uri);
  report(del.removed, '5. delete', del.removed ? '' : (del as any).reason);

  try {
    const url = await getSignedScanUrl(uri, 2);
    const res = await fetch(url);
    report(res.status === 404, '6. gone after delete',
      res.status === 404 ? '' : `still readable, HTTP ${res.status}`);
  } catch (e: any) {
    report(false, '6. gone after delete', e?.message ?? 'check failed');
  }

  console.log(failed === 0
    ? '\nAll checks passed. The bucket is ready for scan images.\n'
    : `\n${failed} check(s) failed. Do not deploy against this bucket yet.\n`);
  return failed === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error('Storage check could not run:', err?.message ?? err);
    process.exit(1);
  });
