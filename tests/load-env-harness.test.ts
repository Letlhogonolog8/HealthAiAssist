/**
 * A server the test harness starts must never hold real external-service
 * credentials. Before this guard, .env's SUPABASE_* reached the harness server
 * and every `npm test` uploaded test images to the production scan bucket.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const PROBE = `
  await import('./server/load-env.ts');
  const keys = ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','SUPABASE_SCAN_BUCKET','TWILIO_AUTH_TOKEN',
    'OPENAI_API_KEY','GOOGLE_CLOUD_PRIVATE_KEY','GOOGLE_CALENDAR_CREDENTIALS','SENDGRID_API_KEY','MODELS_GITHUB_TOKEN',
    'GOOGLE_CALENDAR_TIMEOUT_MS'];
  console.log(JSON.stringify(Object.fromEntries(keys.map(k => [k, process.env[k] ?? null]))));
`;

function probe(harness: boolean) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', PROBE], {
    env: {
      ...process.env,
      NODE_ENV: 'development',
      HEALTHAI_TEST_HARNESS: harness ? 'true' : '',
      SUPABASE_URL: 'https://inherited.example',
      SUPABASE_SERVICE_ROLE_KEY: 'inherited',
      SUPABASE_SCAN_BUCKET: 'inherited',
      TWILIO_AUTH_TOKEN: 'inherited',
      OPENAI_API_KEY: 'inherited',
      GOOGLE_CLOUD_PRIVATE_KEY: 'inherited',
      GOOGLE_CALENDAR_CREDENTIALS: 'inherited',
      SENDGRID_API_KEY: 'inherited',
      MODELS_GITHUB_TOKEN: 'inherited',
      GOOGLE_CALENDAR_TIMEOUT_MS: '300',
    },
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop()!);
}

test('a harness-started process holds no external-service credentials', () => {
  const env = probe(true);
  for (const key of Object.keys(env).filter((k) => k !== 'GOOGLE_CALENDAR_TIMEOUT_MS')) {
    assert.equal(env[key], null, `${key} survived in a harness process`);
  }
  assert.equal(env.GOOGLE_CALENDAR_TIMEOUT_MS, '300', 'a tuning knob, not a credential, is kept');
});

test('an ordinary development process is unaffected', () => {
  const env = probe(false);
  assert.notEqual(env.SUPABASE_SCAN_BUCKET, null);
});
