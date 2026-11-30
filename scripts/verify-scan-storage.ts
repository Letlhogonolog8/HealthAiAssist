/**
 * End-to-end check of the scan-image store, before anything depends on it.
 *
 *   npm run verify:scan-storage
 *
 * Checks whichever durable store the application would use, in its order of
 * preference: Google Cloud Storage if configured, otherwise Supabase Storage.
 *
 * The server's start-up check only confirms that credentials are present and
 * look right. A wrong bucket, a missing permission or a public bucket passes it
 * and fails — or leaks — at the first real patient's upload. This performs every
 * operation the application does, on a throwaway object holding no patient data:
 *
 *   1. credentials accepted
 *   2. upload            (how scans are stored)
 *   3. signed-URL read   (how clinicians view them)
 *   4. NOT public        (an unauthenticated read must be refused)
 *   5. delete            (how an erasure request is honoured)
 *   6. gone              (it no longer reads back)
 *
 * Reads credentials from .env. Never prints a key or a signed URL.
 */
import '../server/load-env';
import {
  isScanObjectStoreAvailable,
  uploadToGoogleCloudStorage,
  getSignedScanUrl,
  deleteScanObject,
} from '../server/google-cloud-service';
import {
  isSupabaseScanStoreAvailable,
  isPrivilegedSupabaseKey,
  describeSupabaseKey,
  uploadToSupabaseStorage,
  getSignedSupabaseUrl,
  deleteSupabaseObject,
  parseSupabaseUri,
} from '../server/supabase-storage';

interface Store {
  name: string;
  upload(bytes: Buffer, objectName: string): Promise<string>;
  sign(uri: string): Promise<string>;
  publicUrl(uri: string): string;
  remove(uri: string): Promise<{ removed: boolean; reason?: string }>;
  permissionHint: string;
}

function pickStore(): Store | string {
  const gcsVars = ['GOOGLE_CLOUD_PROJECT_ID', 'GOOGLE_CLOUD_CLIENT_EMAIL', 'GOOGLE_CLOUD_PRIVATE_KEY', 'GOOGLE_CLOUD_SCAN_BUCKET'];
  const sbVars = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SCAN_BUCKET'];
  const has = (keys: string[]) => keys.every((k) => (process.env[k] || '').trim());

  if (has(gcsVars) && isScanObjectStoreAvailable()) {
    const bucket = process.env.GOOGLE_CLOUD_SCAN_BUCKET!;
    return {
      name: `Google Cloud Storage (bucket ${bucket})`,
      upload: (b, n) => uploadToGoogleCloudStorage(b, n, 'text/plain', bucket),
      sign: (u) => getSignedScanUrl(u, 2),
      publicUrl: (u) => `https://storage.googleapis.com/${u.slice('gs://'.length)}`,
      remove: (u) => deleteScanObject(u) as any,
      permissionHint: 'grant "Storage Object User" on the bucket to the service account',
    };
  }

  if (has(sbVars)) {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    if (!isPrivilegedSupabaseKey(key)) {
      return (
        `SUPABASE_SERVICE_ROLE_KEY is ${describeSupabaseKey(key)}, not a secret key. ` +
        'In Supabase → Project Settings → API Keys, copy the key under "Secret keys" ' +
        '(it starts with sb_secret_), not the publishable one.'
      );
    }
    if (!isSupabaseScanStoreAvailable()) return 'Supabase Storage did not initialise.';
    const base = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
    return {
      name: `Supabase Storage (bucket ${process.env.SUPABASE_SCAN_BUCKET})`,
      upload: (b, n) => uploadToSupabaseStorage(b, n, 'text/plain'),
      sign: (u) => getSignedSupabaseUrl(u, 2),
      publicUrl: (u) => {
        const p = parseSupabaseUri(u)!;
        return `${base}/storage/v1/object/public/${p.bucket}/${p.path}`;
      },
      remove: (u) => deleteSupabaseObject(u) as any,
      permissionHint: 'check the bucket name exists, exactly as typed, in this project',
    };
  }

  const missingSb = sbVars.filter((k) => !(process.env[k] || '').trim());
  return `No store configured. For Supabase, missing from .env: ${missingSb.join(', ')}`;
}

let failed = 0;
function report(ok: boolean, step: string, detail = ''): void {
  if (!ok) failed += 1;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? ` — ${detail}` : ''}`);
}

async function main(): Promise<number> {
  console.log('\nScan storage check\n');
  const store = pickStore();
  if (typeof store === 'string') {
    console.error(`  ${store}\n`);
    return 1;
  }
  console.log(`  Store: ${store.name}\n`);
  report(true, '1. credentials accepted');

  const name = `_healthcheck/verify-${Date.now()}.txt`;
  const payload = Buffer.from(`HealthAI storage check ${new Date().toISOString()}\n`);
  let uri = '';
  try {
    uri = await store.upload(payload, name);
    report(true, '2. upload', uri);
  } catch (e: any) {
    report(false, '2. upload', `${e?.message ?? 'failed'} — ${store.permissionHint}`);
    return 1;
  }

  try {
    const res = await fetch(await store.sign(uri));
    const body = Buffer.from(await res.arrayBuffer());
    report(res.status === 200 && body.equals(payload), '3. signed-URL read',
      res.status === 200 ? 'content matches' : `HTTP ${res.status}`);
  } catch (e: any) {
    report(false, '3. signed-URL read', e?.message ?? 'failed');
  }

  try {
    const res = await fetch(store.publicUrl(uri));
    const refused = res.status >= 400 && res.status < 500;
    report(refused, '4. NOT publicly readable',
      res.status === 200
        ? 'THE BUCKET IS PUBLIC — make it private before storing any scan'
        : `unauthenticated read refused with HTTP ${res.status}`);
  } catch (e: any) {
    report(false, '4. NOT publicly readable', e?.message ?? 'check failed');
  }

  const del = await store.remove(uri);
  report(del.removed, '5. delete', del.removed ? '' : (del.reason ?? 'failed'));

  try {
    const res = await fetch(await store.sign(uri));
    report(res.status >= 400, '6. gone after delete',
      res.status >= 400 ? '' : `still readable, HTTP ${res.status}`);
  } catch {
    // Signing a missing object fails outright on some stores: that is "gone".
    report(true, '6. gone after delete', 'no longer exists');
  }

  console.log(failed === 0
    ? '\nAll checks passed. The store is ready for scan images.\n'
    : `\n${failed} check(s) failed. Do not deploy against this store yet.\n`);
  return failed === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error('Storage check could not run:', err?.message ?? err);
    process.exit(1);
  });
