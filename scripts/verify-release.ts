/**
 * Pre-release check: every model is bound to the artifact its figures describe.
 *
 *   npm run verify:release
 *
 * Run on a machine that holds the model weights, before any deployment.
 *
 * CI cannot do this. The repository is public and the weights are not in it,
 * so CI has no artifact to fingerprint, and the tests that would check a
 * binding skip there (tests/model-governance.test.ts and others —
 * "model artifacts absent (gitignored)"). That is the right behaviour for CI.
 * It is the wrong behaviour for a release, and this script is the inverse of
 * it: where CI skips on a missing artifact, this FAILS on one. A release check
 * that can pass without the weights present checks nothing.
 *
 * Passes only when, for every modality in MODEL_REGISTRY:
 *   enabled  → state 'matched' and mayServe: the file on disk is the file the
 *              published sensitivity and specificity were measured on;
 *   disabled → state 'withdrawn' and mayServe false: switched off on purpose,
 *              and the record still names the file it is about.
 *
 * Anything else fails: 'drifted' (a different file than the one measured),
 * 'unknown' (no file could be fingerprinted), 'unbound' (no measurement
 * recorded). Paths honour the same *_MODEL_PATH overrides the services use, so
 * this fingerprints the file that would actually be served.
 *
 * Needs no database. `npm run verify:release` then runs the test files whose
 * artifact-bound assertions CI skips; those do need TEST_DATABASE_URL.
 */
import { MODEL_REGISTRY } from '../server/model-availability';
import { allGovernanceStatuses } from '../server/model-governance';

interface Row {
  modality: string;
  expected: string;
  state: string;
  mayServe: boolean;
  fingerprint: string;
  ok: boolean;
  why: string;
}

async function main(): Promise<number> {
  const statuses = await allGovernanceStatuses();
  const rows: Row[] = statuses.map((s) => {
    const enabled = MODEL_REGISTRY[s.modality as keyof typeof MODEL_REGISTRY]?.enabled === true;
    const expected = enabled ? 'matched' : 'withdrawn';
    const ok = enabled
      ? s.state === 'matched' && s.mayServe === true
      : s.state === 'withdrawn' && s.mayServe === false;

    let why = '';
    if (!ok) {
      if (s.state === 'unknown') {
        why =
          'no artifact could be fingerprinted — is the weight file present? ' +
          '(place it under dataset/ or set the *_MODEL_PATH variable)';
      } else if (s.state === 'drifted') {
        why =
          `the file on disk (${s.deployedFingerprint}) is not the one measured ` +
          `(${s.measuredFingerprint}); the published figures do not describe it`;
      } else if (s.state === 'unbound') {
        why = 'no measurement binding is recorded for this modality';
      } else {
        why = s.explanation;
      }
    }

    return {
      modality: s.modality,
      expected,
      state: s.state,
      mayServe: s.mayServe,
      fingerprint: s.deployedFingerprint ?? '—',
      ok,
      why,
    };
  });

  console.log('\nRelease check — measurement bindings\n');
  for (const r of rows) {
    const mark = r.ok ? 'PASS' : 'FAIL';
    console.log(
      `  ${mark}  ${r.modality.padEnd(12)} expected ${r.expected.padEnd(9)} ` +
        `got ${r.state.padEnd(9)} mayServe=${String(r.mayServe).padEnd(5)} ` +
        `artifact ${r.fingerprint}`
    );
    if (r.why) console.log(`        ${r.why}`);
  }

  const failed = rows.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(
      `\nREFUSED: ${failed.length} of ${rows.length} modalities are not bound as expected. ` +
        'Do not release.\n'
    );
    return 1;
  }
  console.log(`\nAll ${rows.length} modalities bound as expected.\n`);
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error('Release check could not run:', err);
    process.exit(1);
  });
