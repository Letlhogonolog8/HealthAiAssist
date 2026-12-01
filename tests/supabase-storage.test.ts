/**
 * Supabase Storage as a scan store: the properties that would hurt if lost.
 *
 * The storage client is replaced by a recording fake, so these pin THIS
 * module's behaviour — URI shape, refusals, and above all that a deletion is
 * reported honestly — not Supabase's HTTP API. The real bucket is exercised end
 * to end by `npm run verify:scan-storage`.
 */
import { describe, test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

import {
  isPrivilegedSupabaseKey,
  isSupabaseScanStoreAvailable,
  parseSupabaseUri,
  uploadToSupabaseStorage,
  getSignedSupabaseUrl,
  downloadSupabaseObject,
  deleteSupabaseObject,
  setSupabaseStorageClientForTests,
  type StorageClientLike,
} from '../server/supabase-storage';
import { removeStoredObject } from '../server/object-store';
import { normaliseUri, scopeOf } from '../server/object-audit';

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (payload: object) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.signature`;
const SERVICE_KEY = jwt({ role: 'service_role', iss: 'supabase' });
const ANON_KEY = jwt({ role: 'anon', iss: 'supabase' });

interface Call { op: string; bucket: string; args: unknown[] }

function fakeClient(behaviour: {
  uploadError?: string;
  signError?: string;
  removeError?: string;
  removeThrows?: boolean;
  download?: Buffer | null;
} = {}): { client: StorageClientLike; calls: Call[] } {
  const calls: Call[] = [];
  const client: StorageClientLike = {
    storage: {
      from(bucket: string) {
        return {
          async upload(path, body, options) {
            calls.push({ op: 'upload', bucket, args: [path, body.byteLength, options] });
            return { data: { path }, error: behaviour.uploadError ? { message: behaviour.uploadError } : null };
          },
          async createSignedUrl(path, expires) {
            calls.push({ op: 'sign', bucket, args: [path, expires] });
            return behaviour.signError
              ? { data: null, error: { message: behaviour.signError } }
              : { data: { signedUrl: `https://example.supabase.co/signed/${path}?token=t` }, error: null };
          },
          async download(path) {
            calls.push({ op: 'download', bucket, args: [path] });
            return behaviour.download
              ? { data: new Blob([behaviour.download]), error: null }
              : { data: null, error: { message: 'Object not found' } };
          },
          async remove(paths) {
            calls.push({ op: 'remove', bucket, args: [paths] });
            if (behaviour.removeThrows) throw new Error('network down');
            return behaviour.removeError
              ? { data: null, error: { message: behaviour.removeError } }
              : { data: [], error: null };
          },
        };
      },
    },
  };
  return { client, calls };
}

const ENV_KEYS = ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SCAN_BUCKET'] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

function configure(key = SERVICE_KEY): void {
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = key;
  process.env.SUPABASE_SCAN_BUCKET = 'scans-test';
}

after(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  setSupabaseStorageClientForTests(undefined);
});

describe('which keys may be trusted with deletion', () => {
  test('a service-role JWT and a secret key are accepted', () => {
    assert.equal(isPrivilegedSupabaseKey(SERVICE_KEY), true);
    assert.equal(isPrivilegedSupabaseKey('sb_secret_abc123'), true);
  });

  test('the public anon and publishable keys are refused', () => {
    // With these, row-level security makes remove() delete nothing and still
    // report no error, so erasure would claim scans gone that are not.
    assert.equal(isPrivilegedSupabaseKey(ANON_KEY), false);
    assert.equal(isPrivilegedSupabaseKey('sb_publishable_abc123'), false);
    assert.equal(isPrivilegedSupabaseKey('not-a-key'), false);
  });

  test('with the anon key the store reports itself unavailable', () => {
    configure(ANON_KEY);
    setSupabaseStorageClientForTests(fakeClient().client);
    assert.equal(isSupabaseScanStoreAvailable(), false);
  });
});

describe('object URIs', () => {
  test('parse into bucket and path', () => {
    assert.deepEqual(parseSupabaseUri('sb://scans/series/7/1.2.3/00001.dcm'), {
      bucket: 'scans',
      path: 'series/7/1.2.3/00001.dcm',
    });
  });

  test('traversal-shaped and malformed URIs are refused', () => {
    for (const bad of [
      'sb://scans/../other/x.dcm',
      'sb://scans/a//b.dcm',
      'sb:///x.dcm',
      'sb://scans/',
      'gs://scans/x.dcm',
      'file://x.dcm',
    ]) {
      assert.equal(parseSupabaseUri(bad), null, bad);
    }
  });
});

describe('upload, read and sign', () => {
  beforeEach(() => configure());

  test('upload returns an sb:// URI in the configured bucket and never overwrites', async () => {
    const { client, calls } = fakeClient();
    setSupabaseStorageClientForTests(client);
    const uri = await uploadToSupabaseStorage(Buffer.from('pixels'), 'scans/42/a.jpg', 'image/jpeg');
    assert.equal(uri, 'sb://scans-test/scans/42/a.jpg');
    const [path, size, options] = calls[0].args as [string, number, any];
    assert.equal(calls[0].bucket, 'scans-test');
    assert.equal(path, 'scans/42/a.jpg');
    assert.equal(size, 6);
    assert.equal(options.upsert, false, 'an existing image must never be silently replaced');
    assert.equal(options.contentType, 'image/jpeg');
  });

  test('an upload error is raised, so the caller can fall back rather than lose the image', async () => {
    setSupabaseStorageClientForTests(fakeClient({ uploadError: 'Bucket not found' }).client);
    await assert.rejects(
      uploadToSupabaseStorage(Buffer.from('x'), 'a.jpg', 'image/jpeg'),
      /Bucket not found/
    );
  });

  test('signed URLs are requested in seconds and short-lived', async () => {
    const { client, calls } = fakeClient();
    setSupabaseStorageClientForTests(client);
    const url = await getSignedSupabaseUrl('sb://scans-test/a.jpg', 10);
    assert.match(url, /token=/);
    assert.deepEqual(calls[0].args, ['a.jpg', 600]);
  });

  test('a signing failure is raised, never turned into an unsigned link', async () => {
    setSupabaseStorageClientForTests(fakeClient({ signError: 'Object not found' }).client);
    await assert.rejects(getSignedSupabaseUrl('sb://scans-test/a.jpg'), /Object not found/);
  });

  test('download returns the bytes, or null when the object cannot be read', async () => {
    setSupabaseStorageClientForTests(fakeClient({ download: Buffer.from('dicom') }).client);
    assert.equal((await downloadSupabaseObject('sb://scans-test/a.dcm'))?.toString(), 'dicom');
    setSupabaseStorageClientForTests(fakeClient({ download: null }).client);
    assert.equal(await downloadSupabaseObject('sb://scans-test/a.dcm'), null);
  });
});

describe('deletion is reported honestly', () => {
  beforeEach(() => configure());

  test('a successful delete removes exactly that path', async () => {
    const { client, calls } = fakeClient();
    setSupabaseStorageClientForTests(client);
    const out = await deleteSupabaseObject('sb://scans-test/series/7/00001.dcm');
    assert.equal(out.removed, true);
    assert.deepEqual(calls[0], { op: 'remove', bucket: 'scans-test', args: [['series/7/00001.dcm']] });
  });

  test('a store error is reported as NOT removed, with the reason', async () => {
    setSupabaseStorageClientForTests(fakeClient({ removeError: 'permission denied' }).client);
    const out = await deleteSupabaseObject('sb://scans-test/a.jpg');
    assert.equal(out.removed, false);
    assert.match((out as any).reason, /permission denied/);
  });

  test('a thrown network failure is reported as NOT removed, never raised', async () => {
    setSupabaseStorageClientForTests(fakeClient({ removeThrows: true }).client);
    const out = await deleteSupabaseObject('sb://scans-test/a.jpg');
    assert.equal(out.removed, false);
    assert.match((out as any).reason, /network down/);
  });

  test('without a privileged key nothing is claimed removed', async () => {
    configure(ANON_KEY);
    setSupabaseStorageClientForTests(undefined);
    const out = await deleteSupabaseObject('sb://scans-test/a.jpg');
    assert.equal(out.removed, false);
  });

  test('erasure routes sb:// objects through this module', async () => {
    const { client, calls } = fakeClient();
    setSupabaseStorageClientForTests(client);
    const out = await removeStoredObject('sb://scans-test/scans/9/b.jpg');
    assert.equal(out.removed, true);
    assert.equal(calls[0].op, 'remove');
    assert.deepEqual(calls[0].args, [['scans/9/b.jpg']]);
  });
});

describe('the orphan audit understands sb://', () => {
  test('sb:// URIs are normalised and scoped by bucket', () => {
    assert.equal(normaliseUri('  sb://scans/a.jpg '), 'sb://scans/a.jpg');
    assert.equal(scopeOf('sb://scans/a.jpg'), 'sb://scans');
  });
});
