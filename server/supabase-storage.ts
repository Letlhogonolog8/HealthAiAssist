/**
 * Supabase Storage as the durable store for scan images and DICOM objects.
 *
 * A third storage scheme beside `gs://` (Google Cloud Storage) and `file://`
 * (the local uploads/ tree): rows store `sb://<bucket>/<path>`.
 *
 * Configured by three server-only variables:
 *
 *   SUPABASE_URL                https://<project-ref>.supabase.co
 *   SUPABASE_SERVICE_ROLE_KEY   the project's service-role (or secret) key
 *   SUPABASE_SCAN_BUCKET        a PRIVATE bucket
 *
 * The key bypasses row-level security, so it must never reach the browser. It
 * is read only here, and the client bundle only ever receives VITE_-prefixed
 * variables. The bucket must be private: access to an image is granted per
 * request, after the route has authorised the user, by a signed URL that
 * expires in minutes.
 *
 * Deletion is the operation that matters most. It is how an erasure request is
 * honoured, and the failure to avoid is the one server/object-store.ts exists
 * for: a deletion that did not happen, reported as one. So delete reports an
 * outcome and never swallows an error. A path that is already absent counts as
 * removed — the goal is its absence, as with file://.
 */
import { createClient } from '@supabase/supabase-js';

const SCHEME = 'sb://';

/** The slice of the Supabase storage client this module uses. Injectable for tests. */
export interface StorageBucketApi {
  upload(
    path: string,
    body: Uint8Array,
    options: { contentType: string; upsert: boolean; cacheControl: string }
  ): Promise<{ data: unknown; error: { message: string } | null }>;
  createSignedUrl(
    path: string,
    expiresInSeconds: number
  ): Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
  download(path: string): Promise<{ data: Blob | null; error: { message: string } | null }>;
  remove(paths: string[]): Promise<{ data: unknown[] | null; error: { message: string } | null }>;
}

export interface StorageClientLike {
  storage: { from(bucket: string): StorageBucketApi };
}

let client: StorageClientLike | null | undefined;

/**
 * Whether a key is privileged enough to be trusted with deletion.
 *
 * This matters for erasure, not only for access. With the public anon or
 * publishable key, row-level security makes remove() delete nothing and still
 * answer with an empty list and no error — indistinguishable from "already
 * absent". Erasure would then report a scan as deleted while it stayed in the
 * bucket. So only a service-role JWT or a new-style secret key is accepted;
 * anything else leaves Supabase Storage unconfigured, loudly.
 */
/** What kind of key this is, for messages. Never includes any part of the key. */
export function describeSupabaseKey(key: string): string {
  const k = key.trim();
  if (!k) return 'empty';
  if (k.startsWith('sb_secret_')) return 'a secret key';
  if (k.startsWith('sb_publishable_')) return 'the publishable key (the public one)';
  const parts = k.split('.');
  if (parts.length === 3) {
    try {
      const role = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))?.role;
      if (role === 'service_role') return 'a service_role key';
      if (role === 'anon') return 'the anon key (the public one)';
      return `a JWT with role "${role}"`;
    } catch {
      return 'a token that does not decode — probably a partial paste';
    }
  }
  return 'an unrecognised format — probably a partial paste';
}

export function isPrivilegedSupabaseKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  if (key.startsWith('sb_publishable_')) return false;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

let warnedUnprivileged = false;

function configured(): { url: string; key: string; bucket: string } | null {
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = (process.env.SUPABASE_SCAN_BUCKET || '').trim();
  if (!url || !key || !bucket) return null;
  if (!isPrivilegedSupabaseKey(key)) {
    if (!warnedUnprivileged) {
      warnedUnprivileged = true;
      console.error(
        `SUPABASE_SERVICE_ROLE_KEY is ${describeSupabaseKey(key)}, not a secret or ` +
          'service_role key. Supabase Storage stays DISABLED: with a public key, deletion ' +
          'silently does nothing and erasure would report scans removed that are not.'
      );
    }
    return null;
  }
  return { url, key, bucket };
}

function getClient(): StorageClientLike | null {
  if (client !== undefined) return client;
  const cfg = configured();
  client = cfg
    ? (createClient(cfg.url, cfg.key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      }) as unknown as StorageClientLike)
    : null;
  return client;
}

/** Tests only: substitute the client, or pass undefined to re-read the environment. */
export function setSupabaseStorageClientForTests(replacement: StorageClientLike | null | undefined): void {
  client = replacement;
}

export function isSupabaseScanStoreAvailable(): boolean {
  return configured() !== null && getClient() !== null;
}

export function supabaseScanBucket(): string | null {
  return configured()?.bucket ?? null;
}

/** `sb://bucket/a/b.dcm` → { bucket, path }. Null for anything else. */
export function parseSupabaseUri(uri: string): { bucket: string; path: string } | null {
  if (!uri.startsWith(SCHEME)) return null;
  const rest = uri.slice(SCHEME.length);
  const slash = rest.indexOf('/');
  if (slash <= 0 || slash === rest.length - 1) return null;
  const bucket = rest.slice(0, slash);
  const path = rest.slice(slash + 1);
  // Refuse traversal-shaped paths outright rather than trust the store to.
  if (path.split('/').some((segment) => segment === '..' || segment === '')) return null;
  return { bucket, path };
}

export async function uploadToSupabaseStorage(
  bytes: Buffer,
  objectName: string,
  contentType: string
): Promise<string> {
  const c = getClient();
  const bucket = supabaseScanBucket();
  if (!c || !bucket) throw new Error('Supabase Storage is not configured');

  const { error } = await c.storage.from(bucket).upload(objectName, new Uint8Array(bytes), {
    contentType,
    // Never overwrite: an object name is generated per upload, and silently
    // replacing an existing image would detach a stored result from its pixels.
    upsert: false,
    // Patient imaging: never cached by an intermediary.
    cacheControl: '0',
  });
  if (error) throw new Error(`Supabase Storage upload failed: ${error.message}`);
  return `${SCHEME}${bucket}/${objectName}`;
}

/** A short-lived read URL. Callers must have authorised the request first. */
export async function getSignedSupabaseUrl(uri: string, ttlMinutes = 10): Promise<string> {
  const c = getClient();
  const parsed = parseSupabaseUri(uri);
  if (!c) throw new Error('Supabase Storage is not configured');
  if (!parsed) throw new Error(`Not a Supabase Storage object URI: ${uri}`);
  const { data, error } = await c.storage
    .from(parsed.bucket)
    .createSignedUrl(parsed.path, Math.max(1, Math.round(ttlMinutes * 60)));
  if (error || !data?.signedUrl) {
    throw new Error(`Supabase Storage signing failed: ${error?.message ?? 'no URL returned'}`);
  }
  return data.signedUrl;
}

/** The object's bytes, server-side, or null if it cannot be read. */
export async function downloadSupabaseObject(uri: string): Promise<Buffer | null> {
  const c = getClient();
  const parsed = parseSupabaseUri(uri);
  if (!c || !parsed) return null;
  const { data, error } = await c.storage.from(parsed.bucket).download(parsed.path);
  if (error || !data) return null;
  return Buffer.from(await data.arrayBuffer());
}

export async function deleteSupabaseObject(
  uri: string
): Promise<{ removed: true; uri: string } | { removed: false; uri: string; reason: string }> {
  const c = getClient();
  if (!c) return { removed: false, uri, reason: 'Supabase Storage is not configured' };
  const parsed = parseSupabaseUri(uri);
  if (!parsed) return { removed: false, uri, reason: 'not a Supabase Storage object URI' };

  try {
    // remove() answers with the objects it deleted. An absent path comes back
    // as an empty list with no error, which is the state erasure wants. A
    // permission or network failure comes back as an error and is reported.
    const { error } = await c.storage.from(parsed.bucket).remove([parsed.path]);
    if (error) return { removed: false, uri, reason: error.message };
    return { removed: true, uri };
  } catch (error: any) {
    return { removed: false, uri, reason: error?.message ?? 'Supabase Storage delete failed' };
  }
}
