# Deploying to Render

Two services from `render.yaml`: the web app (`healthai-assistant`) and a
**private** inference service (`healthai-inference`) that only the web app can
reach. The database is your existing Supabase project.

Everything in this guide was checked on 2026-11-30 against a local replica;
what could not be checked without your Render account is marked.

---

## Free demo instead (chosen 2026-12-01)

`render.free.yaml` deploys the web app alone on Render's free plan: **no card,
no AI analysis.** Private services and the ~2 GB the models need are paid-only,
so every scan is stored in Supabase Storage and queued for a clinician with no
automated result, and the model cards show all three modalities DISABLED.
The free instance sleeps after ~15 minutes idle; the next visit takes about a
minute. **Not for real patients.**

In the Blueprint form set **Blueprint Path** to `render.free.yaml`. Steps 2
(token) and 3 (DICOM salt) below do not apply. Everything else does, including
the database migration, which is **required before the first deploy**: the code
expects `medical_scans.triage_level`, and production still has `risk_level`.

Checked 2026-12-01 by booting exactly this configuration locally in production
mode with the model files removed: started cleanly, `/api/ready` ready,
database ok, sessions in Postgres, scan storage on the real Supabase bucket.

To move to the full deployment later, create a new Blueprint from `render.yaml`.

---

## Before you start

### 1. `main` must have the current code

Render deploys `main`. Merge the open pull request from
`fix/remove-fabricated-ai-results` first. Until it is merged, `main` is the
August code, including the fabricated "99.2% Accuracy" tile.

### 2. A read-only token for the model weights

The weights are in the **private** repository
`Letlhogonolog8/HealthAiAssist-models`. Both services download them at build
time and refuse any file whose SHA-256 differs from `inference/models.manifest`.

1. GitHub → **Settings** → **Developer settings** → **Personal access tokens**
   → **Fine-grained tokens** → **Generate new token**
2. **Repository access:** *Only select repositories* → `HealthAiAssist-models`
3. **Permissions → Repository → Contents:** *Read-only*. Nothing else.
4. Expiry: pick a date and put a reminder in your calendar. An expired token
   fails the next build. It does not affect the running service.

This is `MODELS_GITHUB_TOKEN`, set on **both** services.

### 3. Generate the one new secret

```bash
npm run secrets
```

Use only its **`DICOM_UID_SALT`** line. Production has no imaging rows yet, so
any value works now; once scans exist it must **never change**. Do **not**
replace `SESSION_SECRET` or `ENCRYPTION_KEYS` from this output; see the table
below.

### 4. Decide where scan images go

Production refuses to start without durable storage for scan images. Choose
one:

- **Supabase Storage** (chosen 2026-11-30): a **private** bucket in your
  existing Supabase project. Set `SUPABASE_URL`
  (`https://<project-ref>.supabase.co`), `SUPABASE_SERVICE_ROLE_KEY` (the
  **service-role or secret** key; the public anon key is refused on purpose,
  because with it deletion silently does nothing), and `SUPABASE_SCAN_BUCKET`.
  Then run **`npm run verify:scan-storage`**. Free-plan limits: 1 GB total, and
  the project pauses after 7 idle days, which a running deployment prevents
  through its health checks. Data is in Ireland, like the database (DPIA R-13).
- **Google Cloud Storage** (the alternative): a private
  bucket plus a service account, then set `GOOGLE_CLOUD_SCAN_BUCKET`,
  `GOOGLE_CLOUD_PROJECT_ID`, `GOOGLE_CLOUD_CLIENT_EMAIL` and
  `GOOGLE_CLOUD_PRIVATE_KEY`. Bucket in **africa-south1 (Johannesburg)**, public
  access prevention **enforced**, **soft delete off** (otherwise an erased scan
  survives for 7 days), a dedicated service account with **Storage Object User
  on that bucket only**. Then run **`npm run verify:scan-storage`**: it uploads,
  reads via a signed URL, confirms the bucket is not public, deletes and confirms
  deletion. The server's own start-up check only confirms the key *looks* like a
  PEM; on 2026-11-30 the existing machine-level key passed it and could not be
  decoded at all.
- **Demo only:** add `ALLOW_EPHEMERAL_SCAN_STORAGE=true` to the web service.
  Uploaded images are **lost on every redeploy**, leaving results with no image
  behind them. Acceptable for test accounts only.

---

## Create the services

1. Render dashboard → **New** → **Blueprint** → connect
   `Letlhogonolog8/HealthAiAssist`. Render reads `render.yaml`.
2. Render prompts for each variable marked `sync: false`:

| Variable | Service | Value |
|---|---|---|
| `DATABASE_URL` | web | From `.env` (Supabase) |
| `SESSION_SECRET` | web | From `.env`, or a new one if you are rotating (this logs everyone out) |
| `ENCRYPTION_KEYS` | web | **Exactly** the value in `.env`. A new key makes every encrypted row in Supabase unreadable |
| `MODELS_GITHUB_TOKEN` | web **and** inference | The token from step 2 |
| `DICOM_UID_SALT` | inference | From step 3 |
| `PUBLIC_APP_URL` | web | The Render URL, e.g. `https://healthai-assistant.onrender.com`; it is shown after creation, so set it then and redeploy |
| `OPENAI_API_KEY` | web | From `.env` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | web | From `.env` |
| `TWILIO_SMS_NUMBER` | web | Leave blank to use `TWILIO_PHONE_NUMBER` |
| `GOOGLE_CALENDAR_CREDENTIALS`, `GOOGLE_CALENDAR_ID` | web | From `.env` (the full JSON on one line) |
| `SENDGRID_API_KEY`, `NOTIFICATION_FROM_EMAIL` | web | Leave blank: email is then reported as unavailable on `/api/ready` |
| `GOOGLE_CLOUD_*` (4) | web | Step 4 |

3. **Plans.** The inference service is a *private service*, which needs a
   paid Render plan. `render.yaml` sizes it at `standard`, because two
   resident models plus TensorFlow use about 1.5 GB of memory. Check Render's
   current pricing before confirming.

*Not checked without your account:* that Render offers Python **3.11.9**
exactly. If the inference build says that version is unavailable, change
`PYTHON_VERSION` in `render.yaml` to another 3.11 release (any 3.11 works; the
replica used 3.11.18). Do not go to 3.12: TensorFlow 2.13 does not support it.

---

## The database

The Supabase schema is behind the code. It is missing `detection_runs` and
`detection_candidates`, and `medical_scans` still has `risk_level`.

**Use `npm run db:migrate-all` only. Never `npm run db:push` or
`drizzle-kit push` against production.** A dry run on a copy of production
showed `drizzle-kit push` would:

- **drop the `session` table**
- drop the index that allows only one detection run per series
- remove the `CHECK` constraints on `scan_outcomes`
- turn the unique imaging UID indexes into non-unique ones

`db:migrate-all` is additive and idempotent, and was rehearsed on a full copy
of production on 2026-11-30: all 16 migrations applied, the 6 user accounts
intact, and the full test suite run against the result.

---

## After the first deploy

1. `https://<your-app>/api/ready` must return **200**, with `database: ok` and
   `inference: configured`.
2. `https://<your-app>/api/models/cards`: skin **CURRENT**, lung nodule
   **VALIDATION**, lung **DISABLED**. If skin or lung nodule shows DISABLED,
   the weights did not arrive or did not match. Read the build log for
   `fetch-models: REFUSED`.
3. Sign in as each **staff** account (admin, doctor, radiologist) and **enrol
   in MFA**. Only then set `MFA_ENFORCE=true` and redeploy. Enforcing before
   enrolment locks out all three, including the admin.
4. Leave `CARE_RELATIONSHIP_ENFORCE=false` until the rule covering a
   radiologist reviewing the reading queue is fixed. Shadow mode showed
   enforcement would block the radiologist's normal work.
5. Before every later deployment: `npm run verify:release`
   (`docs/RELEASE_CHECK.md`).
