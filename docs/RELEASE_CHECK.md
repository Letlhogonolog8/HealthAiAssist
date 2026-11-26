# Release check

**Run before every deployment, on a machine that holds the model weights.**

```bash
npm run verify:release            # bindings + the suites CI cannot run
npm run verify:release:bindings   # bindings only — no database needed
```

**Owner:** Letlhogonolo Matlaela (assigned 2026-11-26). Runs it before every
deployment, and decides whether a refusal blocks the release.

---

## Why this exists

The repository is public and the model weights are not in it, so CI has no
artifact to fingerprint. The tests that check a model is bound to the file its
published figures describe therefore skip in CI, with the reason
`model artifacts absent (gitignored)`. That is correct for CI.

It means CI **cannot** tell you whether the file you are about to serve is the
one whose sensitivity and specificity you publish. This check can, and it is
built the opposite way round: where CI skips on a missing artifact, this
**fails** on one. A release check that passes without the weights checks
nothing.

## What passing means

| Modality | Must be | Meaning |
|---|---|---|
| enabled (`skin`, `lung_nodule`) | `matched`, may serve | The file on disk is the file that was measured |
| disabled (`lung`) | `withdrawn`, may not serve | Switched off on purpose; the record still names its file |

Anything else refuses the release:

- **`drifted`** — a different file from the one measured. The published figures
  do not describe what would be served.
- **`unknown`** — no file could be fingerprinted. Weights missing, or a
  `*_MODEL_PATH` variable pointing somewhere empty.
- **`unbound`** — no measurement recorded for that modality.

Paths honour `SKIN_CANCER_MODEL_PATH`, `LUNG_CANCER_MODEL_PATH` and
`LUNG_NODULE_MODEL_PATH`, so on a deployment that mounts its weights elsewhere
the check fingerprints the file that would actually be served.

## Setup for the full check

The suite half needs the disposable test database:

```bash
export TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5434/healthai_test"
export HEALTHAI_TEST_HARNESS=true
```

For full coverage, also start the inference service and set
`INFERENCE_URL=http://127.0.0.1:8001`. Without it, the 7 tests that exercise
the live inference path skip; everything artifact-bound still runs.

## Verified 2026-11-26

| Case | Result |
|---|---|
| Weights present | 3/3 bound; suites 41 tests, 34 pass, 0 fail, 7 skipped (all `INFERENCE_URL`) |
| Weights absent | **Refused** — all 3 `unknown`, exit 1 |
| Skin pointed at the nodule model's file | **Refused** — skin `drifted`, deployed `9faf49cdca48` against measured `ed06b8a0468e`, exit 1 |

## What it does not cover

It confirms the right files are in place. It does not re-measure performance;
that is `scripts/verify-lung-nodule-operating-point.py` and
`scripts/evaluate-model.py`, which take longer and need the test datasets. It
says nothing about clinical validity — see `MODEL_CARDS.md`.
