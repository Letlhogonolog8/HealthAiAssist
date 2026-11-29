# Data Protection Impact Assessment

**Subject:** HealthAI Assistant — cancer screening triage platform
**Legislation:** Protection of Personal Information Act 4 of 2013 (POPIA), South Africa
**Assessment date:** August 2026
**Status:** Draft. Not yet signed off by an Information Officer, because none has
been appointed — this is itself finding R-01 below.

---

## 0. How to read this document

This is an assessment, not a compliance claim. Several conditions are **not**
met, and they are stated as plainly as the ones that are. A DPIA that finds no
problems has not been performed.

Nothing here asserts certification, accreditation, or approval by any regulator.
The platform holds none.

Every claim about system behaviour cites the code that implements it, so each
one is checkable rather than asserted.

---

## 1. What is being assessed

A platform that accepts a medical image, runs a screening classifier over it,
and routes the result to a clinician for review. It also holds appointments,
clinician–patient messaging, an AI assistant, and an optional genomics module.

**Special personal information under POPIA §26** is processed throughout: health
information is the core of the system, and the genomics module additionally
holds biometric-adjacent data of a kind that implicates blood relatives who never
consented to anything.

### Data subjects

| Group | Data held |
|---|---|
| Patients | Identity, contact details, medical images, screening results, clinical notes, appointments, messages, optionally genotype data |
| Clinicians (doctor, radiologist) | Identity, contact details, specialisation, licence number, activity in the audit trail |
| Administrators | Identity, contact details, activity in the audit trail |
| **Third parties who never used the system** | Emergency contact name and number, held about someone who did not consent — see R-06 |

---

## 2. Processing operations and lawful basis

| # | Operation | Special info? | Basis relied on | Notes |
|---|---|---|---|---|
| P1 | Account creation and authentication | No | §11(1)(b) — necessary to perform a contract | |
| P2 | Storing and analysing a medical image | **Yes** | §27(1)(a) — consent; and §32(1)(a) — processing by a healthcare institution for the proper treatment of the data subject | Consent is obtained at registration; see R-04 on its granularity |
| P3 | Clinician review and sign-off of a result | **Yes** | §32(1)(a) | The mandatory human step; no path bypasses it |
| P4 | Recording a confirmed outcome against a scan | **Yes** | §32(1)(a) and §15(3)(e) — historical, statistical or research purposes | Feeds `GET /api/models/performance` |
| P5 | Clinician–patient messaging | **Yes** | §32(1)(a) | Message bodies encrypted at rest |
| P6 | Appointment scheduling | No | §11(1)(b) | Optional Google Calendar conflict check sends no patient identifiers |
| P7 | **AI assistant — transfer to OpenAI, United States** | **Yes** | §72(1)(a) — explicit consent to the specific transfer | Assessed in detail in §5 |
| P8 | Genomic ingest, polygenic scoring | **Yes** | §27(1)(a) — explicit, granular, revocable consent | Separate consent scopes from all of the above |
| P9 | Audit logging of sensitive access | No | §11(1)(c) — compliance with a legal obligation; §19 accountability | Non-identifying context only |
| P10 | Notification delivery by email/SMS | No | §11(1)(b) | **Carries no clinical content** — see §4.3 |

---

## 3. The eight conditions for lawful processing

| Condition | Status | Assessment |
|---|---|---|
| **§8–9 Accountability** | ✗ **Not met** | No Information Officer registered with the Information Regulator. **R-01** |
| **§10 Minimality** | ~ Partial | Collection is proportionate. *Access* is not: any clinician can read any patient. **R-02** |
| **§11 Consent, justification, objection** | ✓ Met | Consent is append-only, versioned, scoped and revocable. `processing_consents`, `genomic_consents` in `shared/schema.ts`. Revocation takes effect on the next use, not on a nightly job. |
| **§12 Collection directly from the data subject** | ✓ Met | All personal information originates from the data subject or their treating clinician. |
| **§13–14 Purpose specification and retention** | ✗ **Not met** | No retention schedule and no deletion mechanism. Records accumulate indefinitely. **R-03** |
| **§15 Further processing limitation** | ✓ Met | Outcome data is used to measure model performance — a compatible secondary purpose under §15(3)(e), and disclosed. |
| **§16 Information quality** | ~ Partial | Clinical data is clinician-entered and correctable. Patients cannot yet request correction themselves. **R-05** |
| **§17–18 Openness** | ~ Partial | The cross-border disclosure is published unauthenticated at `GET /api/chatbot/disclosure`. There is no general privacy notice. **R-05** |
| **§19 Security safeguards** | ~ Partial | Strong: see §4. Weak: no MFA, no penetration test, broad clinician access. **R-02**, **R-07** |
| **§20 Operator obligations** | ~ Partial | OpenAI is an operator under POPIA. No written operator agreement is in place. **R-08** |
| **§21 Notification of security compromise (§22)** | ✗ **Not met** | No incident response plan, no notification procedure, no defined timeline. **R-09** |
| **§23–25 Data subject participation** | ✗ **Not met** | No access, correction or deletion request flow. **R-05** |
| **§26–27 Special personal information** | ✓ Met | Health data processed under the §32 healthcare authorisation and explicit consent. |
| **§72 Trans-border flows** | ✓ Met | Assessed in §5. This is the strongest area of the implementation. |

---

## 4. Security safeguards in place

### 4.1 Encryption at rest

Clinical free text is encrypted with AES-GCM under a **rotatable keyring**: key
identifiers are embedded in the ciphertext envelope, every listed key can
decrypt, and only the active key encrypts (`server/crypto/keyring.ts`).

This matters more than it might appear. If ciphertext does not record which key
produced it, changing the key makes every existing row unreadable at the instant
of the change — so in practice the key never changes, and a compromised or aged
key stays in service indefinitely. The design decision was made before the first
row was written, because it cannot be retrofitted.

**Encrypted** (`server/crypto/encrypted-fields.ts`):

`chat_messages.message` · `medical_scans.notes` · `medical_scans.findings` ·
`medical_scans.recommendations` · `scan_outcomes.notes` · `users.address` ·
`users.phone` · `users.emergency_contact` ·
`genomic_risk_assessments.caveats` · `genomic_risk_assessments.contributions`

**Deliberately not encrypted**, each with recorded reasoning in the same file:

| Field | Why not |
|---|---|
| `users.email`, `users.username` | Equality lookups on the authentication path. Randomised encryption makes `WHERE email = ?` impossible; protecting these needs a blind index, which leaks equality by design and is a separate decision. |
| `medical_scans.result` | Currently doubles as a status flag matched with `ILIKE`. Encryptable only after those queries move to `predicted_positive`, `triage_level` and `status`. **R-10** |
| `genomic_variants.genotype` | Wrong tool at this scale — 500k–900k rows of two-character calls against a ~90-character envelope each. Needs volume encryption or a sealed per-profile blob. **R-11** |
| `audit_events.detail` | Constrained by design to non-identifying context. An audit log containing the data it audits has multiplied the exposure; the fix is keeping it out, not encrypting it in place. |
| `medical_scans.image_path` | A storage locator, not content. The image is private in both backends and served only through an authorised, audited endpoint. |

An undocumented omission is indistinguishable from an oversight, which is why
the exclusions are enumerated rather than left as an absence.

### 4.2 Access control and audit

- Session-based authentication; bcrypt at cost factor 12.
- Session secret fail-closed: production **refuses to start** without one of at
  least 64 characters (`server/index.ts`).
- Authorisation enforced by an automated matrix that runs in CI on every push
  (`tests/auth-matrix.test.ts`). It exists because several `/api/doctor/*`
  routes were once found serving patient names and clinical notes to anonymous
  callers.
- Append-only `audit_events`; genomic reads additionally logged to
  `genomic_access_log`.
- Scan images are private objects, readable only through
  `GET /api/scans/:id/image`, which authorises the caller, audits the read, and
  redirects to a signed URL valid for ten minutes.
- Denial responses carry no identifiers — a 403 that echoes the requested
  patient id is an enumeration oracle.

### 4.3 Notification channels carry no clinical content

Email and SMS are not confidential channels: they traverse carrier and
third-party mail infrastructure unencrypted, and land on a lock screen a partner
or colleague can read.

The delivery layer therefore states that something is waiting and where to sign
in to read it — never the finding, the risk level, the modality, or an urgency
cue. Urgency on a lock screen is itself clinical information
(`server/notification-delivery.ts`).

### 4.4 Refusal rather than fabrication

Not conventionally a data-protection control, but it is an information-quality
one under §16. When no validated model can analyse a scan, the system returns
no diagnostic content and queues the scan for a human. A fabricated negative
recorded against a patient is inaccurate personal information with clinical
consequences.

---

## 5. Cross-border transfer — POPIA §72

**This is the highest-risk processing operation in the platform, and the most
carefully handled.**

The AI assistant forwards message content to OpenAI in the United States. That
is a trans-border flow of personal information, potentially special personal
information, to a country without an adequacy finding.

### Controls

| Control | Implementation |
|---|---|
| Redaction before transmission | `server/privacy/redaction.ts` — SA ID numbers, email addresses, SA phone numbers, dates of birth, medical record and file numbers, passport numbers, and long numeric strings are replaced with labelled placeholders |
| Consent checked **per message**, not once at signup | `server/privacy/external-processing.ts` |
| Versioned disclosure | The consent record stores which version of the disclosure text the person actually saw |
| Public disclosure | `GET /api/chatbot/disclosure` — unauthenticated, because someone deciding whether to consent must be able to read it first |
| Revocable, with immediate effect | Consent is re-checked on every message, so withdrawal stops the transfer at once |
| Transfer log | Records who, when, and which *categories* of data — never the values. `scripts/show-transfer-log.ts` |
| Append-only consent history | `processing_consents` — rows are never updated, so grant and revocation history is reconstructable |

### Residual risk

Redaction is pattern-based. It cannot catch personal information a patient
volunteers in prose ("I'm the only person in Nkandla with this condition"). The
mitigation is the disclosure and the consent, not the regex — and the disclosure
should say so explicitly. **R-12**

### A second cross-border flow, less obvious

Patient data is stored in **Supabase, eu-west-1 (Ireland)**. This is also a
§72 transfer and was **not** a deliberate decision — it is the provider's
default region.

The EU has data protection broadly comparable to POPIA, so the §72(1)(b)
"adequate level of protection" route is arguable. But it must be an assessed and
recorded decision rather than an accident of a signup form. Supabase offers no
South African region; if data residency in South Africa becomes a requirement —
which a public-sector deployment may well impose — this needs a different
provider. **R-13**

---

## 5A. Skin-tone estimation — a deliberate special-category inference

Added 2 September 2026. This is the only place where the platform *derives* a
new special personal information attribute rather than storing one it was
given, so it is assessed on its own.

### What is processed

For skin images only, and only after the patient has consented to automated
analysis, the system estimates Individual Typology Angle from the healthy skin
at the border of the image and records **one of six coarse bins** on the scan
row (`medical_scans.skin_tone_bin`). The continuous angle is discarded.

Nothing is derived for lung scans, for images with too little visible skin to
judge, or for scans where the patient declined automated analysis.

### Why this is special personal information

Skin tone is a proxy for race. POPIA §26 prohibits processing race information
except on a §27 ground, and it makes no difference that the value is inferred
rather than declared — an inference used to make decisions about groups is the
thing the section exists to govern.

### The §27 ground relied on

§27(1)(d): processing necessary for historical, statistical or research
purposes, where the purpose serves a public interest and it is impossible to
ask for consent in each case — read together with the patient's specific
consent to automated analysis, which now discloses this derivation in terms
(`DISCLOSURE_VERSION 2026-09-02.v2`).

The public interest is direct and documented: the model card records that the
test set is 96% light-skinned and **cannot** establish performance on darker
skin. Its dark bin holds four images and no benign controls. If sensitivity is
materially lower on darker skin, the platform under-detects melanoma in exactly
the population already facing worse outcomes, while appearing to work. There is
no route to detecting that without recording the stratum.

### Why the alternatives were rejected

- **Not recording it.** Leaves the largest known clinical risk permanently
  unmeasurable. Disclosure without measurement is what the platform already had,
  and it is what this change exists to end.
- **Asking patients to self-report.** More accurate and more respectful, and it
  should replace this when there is a UI and a clinical partner to design it.
  It is not available today and the measurement cannot wait for it.
- **Encrypting the column.** Stratification is a `GROUP BY` over the bin;
  randomised encryption makes that impossible. Same constraint as
  `users.email`. Recorded in `EXCLUDED_FIELDS` with this reasoning.

### Minimisation and controls

| Control | Detail |
|---|---|
| Granularity | Six bins, not the continuous angle. Nothing here needs 41.2° distinguished from 41.8°. |
| New information | None. Derived from an image the system already stores; it changes what is *queryable*, not what is held. |
| Consent | Gated on `ai_image_analysis`. Declining means no estimate is made at all. |
| Clinical visibility | **None.** No clinical view exposes it. A clinician who saw it might, consciously or not, let it move a decision. |
| Erasure | Deleted with the scan row under the existing clinical-retention rules. |
| Aggregate export | The Prometheus series is bin-level counts with no identifier and no join key. |
| Accuracy claim | ITA is stated everywhere as a proxy affected by lighting, white balance, dermoscopy artefacts and tanning — defensible in aggregate, indefensible about an individual. |

### Residual risk

An ethnicity-adjacent attribute now sits in plaintext against clinical records,
queryable by anyone with database access. That is a real increase in exposure
and is not fully mitigated. It is accepted because the alternative is a
permanent inability to detect the disparity the model card already warns about,
and because the attribute is coarse, derived, consented, and invisible to the
people making clinical decisions.

**This assessment should be revisited the moment self-reported skin tone is
available**, which is both more accurate and a better basis than inference.

---

## 6. Risk register

Severity reflects the risk to the **data subject**, not to the project.

| ID | Risk | Severity | Status | Mitigation |
|---|---|---|---|---|
| **R-01** | No Information Officer registered with the Information Regulator | High | Open | The Information Officer is Letlhogonolo Matlaela by default, as director. Registration on the Regulator's eServices portal is still to be done; steps and the record to complete are in [INFORMATION_OFFICER.md](INFORMATION_OFFICER.md). Non-discretionary under §55. |
| **R-02** | Any clinician could read any patient record; no care-relationship check, no break-glass justification | **High** | **Mitigated, shadow mode** | `server/care-relationship.ts`. Relationships derived from appointments and scan assignments; explicit grants and time-boxed break-glass in `care_relationships`; every override audited and notified to administrators. Enforcement is behind `CARE_RELATIONSHIP_ENFORCE` and currently **off** — denials are recorded as `CARE_RELATIONSHIP_WOULD_BLOCK` so the derivation can be measured before it starts refusing clinicians. **Not closed until that flag is on.** |
| **R-03** | No retention schedule; no deletion mechanism | High | **Partially mitigated** | [RETENTION.md](RETENTION.md) and `server/erasure.ts`. Schedule published, erasure implemented and adjudicated per category. **No automatic expiry job**, so §14 is only partly met: records outlive their period until someone requests erasure. |
| **R-04** | Consent for image processing is not as granular as genomic consent | Medium | **Mitigated** | `processing_consents` scope `ai_image_analysis` (`server/privacy/ai-analysis-consent.ts`). Versioned disclosure stating the measured miss rates, the absence of regulatory clearance, and the skin-tone derivation. Declining does not withhold care: the scan is stored and queued for a clinician. |
| **R-05** | No data subject access, correction or erasure request flow; no general privacy notice | High | **Partially mitigated** | Erasure implemented end to end, with an assessment endpoint that states what would be kept and why *before* a request is made. §23 access (a machine-readable export) and a general privacy notice are still absent. |
| **R-06** | Emergency contact details held about a third party who never consented | Medium | Partially mitigated | Encrypted at rest. Needs a retention rule and a notice at capture. |
| **R-07** | No MFA on accounts that can read any patient record | **High** | **Mitigated, shadow mode** | `server/mfa.ts`. Enrolment, challenge, single-use recovery codes, secret encrypted at rest. Enforcement is behind `MFA_ENFORCE` and currently **off** so existing clinicians are not locked out mid-deploy. **Not closed until that flag is on.** |
| **R-08** | No written operator agreement with OpenAI under §20 | Medium | Open | Execute a data processing agreement, or remove the dependency |
| **R-09** | No incident response or §22 breach notification procedure | High | **Partially mitigated** | Written 2026-11-30: [BREACH_PROCEDURE.md](BREACH_PROCEDURE.md), with the Information Officer as incident lead, containment levers specific to this stack, and a 72-hour internal target for notifying the Regulator. **Not closed until exercised once as a tabletop** and until the Information Officer is registered (R-01), since notification is filed from that profile. |
| **R-10** | `medical_scans.result` holds clinical text and is not encrypted | Medium | Open | Move status queries to `status` / `triage_level` / `predicted_positive`, then encrypt |
| **R-11** | Genomic genotype data unencrypted at rest | **High** | Open | Volume encryption or a sealed per-profile blob. Genomic data cannot be reissued if leaked and implicates relatives. |
| **R-12** | Redaction cannot catch self-identifying prose sent to the AI assistant | Medium | Partially mitigated | Consent and disclosure. Disclosure text should state the limit explicitly. |
| **R-13** | Patient data resides in Ireland by provider default, not by decision | Medium | Open | Record the §72(1)(b) assessment, or relocate |
| **R-14** | No independent penetration test | Medium | Open | Commission one from a recognised South African firm |
| **R-15** | Development and production share one database | Medium | **Mitigated — half of it only since 2026-09-22** | Two controls were intended here and only one worked. The refusal — the suite will not run destructively against a remote `DATABASE_URL` without `TEST_ALLOW_SHARED_DATABASE=true` — worked as written. The redirection did not: `tests/helpers/server.ts` resolved `TEST_DATABASE_URL` and handed it to the server it spawns, but `server/load-env.ts` lets `.env` beat the environment in development, so the child overwrote it and connected to the instance in `.env`. `TEST_DATABASE_URL=<disposable> npm test` therefore pointed the *assertions* at the disposable database and the *server under test* at the one serving the application, which is where its users, scans, consents and appointments were created and deleted. Measured on 2026-09-22 by starting a child exactly as the harness does and printing the resolved host. Fixed by exempting `DATABASE_URL` from the `.env` override for a harness-started process only (`HEALTHAI_TEST_HARNESS`), so `.env` still wins for ordinary development — verified in both directions. Residual: separate instances are still to be provisioned, and rows created by earlier runs of the suite are in the shared database's history. |
| **R-16** | Scan images could be written to ephemeral container storage and lost | Medium | **Mitigated** | Production now refuses to start without durable object storage (`server/index.ts`) |
| **R-17** | Skin-tone bin is an ethnicity-adjacent inference held in plaintext and queryable | **High** | **Accepted with controls** | See §5A. Coarse six-bin value, derived from an already-stored image, gated on consent, never shown to clinicians, deleted with the scan. Cannot be encrypted because stratification is a `GROUP BY` over it. Revisit when self-reported tone is available. |
| **R-18** | Fairness measurement could be read as establishing equal performance | **High** | **Mitigated** | `reliable: false` survives to the API, the headline states the dataset *cannot* establish performance on darker skin, and production stratification reports an explicit "not yet" rather than an empty pass. Tests pin all three. |
| **R-19** | A DICOM object sent through the upload path would be stored with its patient-identifying tags intact | **High** (latent) | **Mitigated 2026-09-21** — the analysis path and the no-consent path now persist the de-identified object returned by the inference service (identifiers and private tags removed, instance UIDs replaced, dates to the year), and when the service is unavailable nothing is stored rather than the original. `tests/lung-nodule.test.ts` reads the stored bytes back and asserts the original PatientID and UIDs are absent. Residual: the de-identifier is best-effort PS3.15, unvalidated against a reference implementation; burned-in pixel text is refused only when declared. | `inference/dicom_ingest.py` de-identifies the object it renders for the model, but `server/routes.ts` `persistScanImage` stores the bytes as uploaded — the identified original, not the de-identified copy. Found 2026-09-20; no DICOM has been stored by this path yet (the upload store holds JPEGs only). The upload layer accepts DICOM for any modality — a DICOM submitted as a skin scan is converted for the model and then the *original* bytes are stored; a DICOM submitted as a lung scan is refused before storage now that lung is withdrawn. Close by persisting the de-identified object and never the original, with a test that reads the stored file back and asserts `PatientName` is absent. Until then `docs/DEVICE_INTEGRATION.md`'s statement that the original is never written describes the design, not the behaviour. |
| **R-20** | A model may issue verdicts on inputs it has never been measured on, if the out-of-distribution reference was validated on the wrong domain | **High** | **Occurred and mitigated** | Lung model withdrawn 2026-09-20 after 84 of 87 real CT slices passed its screen (`MODEL_CARDS.md`, `docs/pack/FAILURE_MODES.md` F-08). Consent disclosure re-versioned (`2026-09-20.v3`) so that nobody consents to a model that no longer runs. Standing control: every OOD reference validated against real acquisitions of the domain it must refuse, with pre-set bars, before the model serves. |
| **R-21** | A CT series upload writes the identified originals to a temporary directory on the application host, where they outlive the request if anything goes wrong | **High** | **Mitigated 2026-09-22** | A series arrives as a few hundred identified objects that have to be written somewhere: holding a 150 MB study in memory per concurrent request is not an option, so `server/routes.ts` streams them to disk. One staging directory is created per request, outside `uploads/` so no static handler can serve one, and it is removed in a `finally` that runs on success, on a refused series, on an exception and on a multer size or count limit — that last path previously bypassed the handler entirely and left the partial upload behind. The inference service does the same with its own spool (`tempfile.mkdtemp`, removed in a `finally` that also runs when the client disconnects mid-stream). `tests/dicom-series.test.ts` asserts that no staging directory survives an ingestion or a rejected upload. Residual: a hard process kill between the write and the `finally` leaves identified objects on the host's temporary volume until the OS clears it. That volume is inside the same trust boundary as the running application and is not separately encrypted. |
| **R-22** | Remapped DICOM UIDs could be reversed back to the source PACS, or could collide | **Medium** | **Mitigated 2026-09-22** | UIDs are remapped rather than deleted, because deleting them destroys the study/series/instance tree and with it the ability to assemble a series or find a prior. Hashing them in the clear would preserve the tree and hand anyone holding the stored value a join key back to the source PACS, since the UID space one site emits is small enough to enumerate. The mapping is therefore a salted HMAC-SHA256 truncated to 128 bits and emitted under the PS3.5 Annex B.2 root `2.25.` (`inference/uid_remap.py`), which is collision-resistant at the scale of any study volume and not invertible without the salt. `DICOM_UID_SALT` is generated by `scripts/generate-secrets.ts` and is a key: anyone holding it can confirm a guessed UID, so it is handled like the encryption keys and never logged. Residual: without the variable set the service falls back to a per-process salt and records `uid_mapping_scope: 'ingestion'` on the series, so the degradation is visible in the data rather than assumed away — but a deployment left in that state cannot match a prior study. |
| **R-23** | Erasure does not reach the imaging or detection tables | **Medium** | **Mitigated 2026-09-23** | `server/erasure.ts` now assesses and erases a category of its own, `CT imaging series and detection candidates`, covering `imaging_studies`, `imaging_series`, `imaging_instances`, `detection_runs`, `detection_candidates` and the stored de-identified objects. Two things were wrong rather than one. The first was the missing deletion. The second was the hold itself: it was computed from `medical_scans` alone, so a patient with a CT series and no scan row had **no clinical hold at all** and their imaging would have been erased on request, while a patient with an old scan and a recent series would have had the hold dated from the scan. "Last entry" under the National Health Act means the last entry in the record, so the hold is now the later of the two. Objects are removed before their rows, because a row deleted first leaves pixel data on disk with nothing pointing at it. `tests/erasure-imaging.test.ts` pins all of it, including that another patient's imaging is untouched. **Updated 2026-09-28.** Two further defects closed (`tests/erasure-objects.test.ts`). (1) Scan images were never removed: erasure deleted every `medical_scans` row and left the image each pointed at in storage. Images are now removed first, for scans as for CT. (2) When an object could not be removed, its row was deleted anyway, so nothing recorded what remained. Now a row goes only once its object has: an instance or scan whose object could not be removed is kept (with its series and study), the category is reported as `retained` with a count, and the failed locations and reasons are written to the audit trail as `ERASURE_OBJECTS_RETAINED` — not into the outcome the data subject reads. **Residual:** (a) the Cloud Storage delete permission is a separate IAM grant from write, so a deployment can store and be unable to remove; that surfaces as the retained state above; since 2026-09-28 an administrator can retry it (`POST /api/admin/erasure-requests/:id/retry-objects`, re-assessed, same deletion path, audited) once the cause is fixed. (b) Any erasure executed before 2026-09-28 left its scan images in storage with no row pointing at them. A report-only tool for finding them exists (`scripts/audit-stored-objects.ts`, procedure in `docs/ERASURE_ORPHAN_AUDIT.md`); **the check itself has not been run** and is required if live erasures occurred before `4acae2d`. |

---

## 7. Conclusion

The platform's **technical** safeguards are strong for its stage: rotatable
encryption designed before first write, append-only audit, per-message
cross-border consent with redaction, authorisation enforced in CI, and a design
posture of refusing rather than guessing.

Its **governance** safeguards are largely absent: no Information Officer, no
retention schedule, no data subject rights flow, no breach procedure, no
operator agreement.

That asymmetry is characteristic of a system built by engineers before it
acquired an accountable owner, and the remedy is mostly paperwork and appointment
rather than code. The two highest-severity items that *are* code — R-02
(clinician access breadth) and R-07 (no MFA) — are both scheduled in the build
plan.

Since this assessment was first written, R-02 and R-07 have been implemented and
R-03 and R-05 partly so. Three of those four remain **shadow-mode or partial**,
and the distinction matters: code that can enforce a control is not the same as a
control being enforced. R-02 and R-07 close when `CARE_RELATIONSHIP_ENFORCE` and
`MFA_ENFORCE` are set, which is a deployment decision that should follow a period
of measurement, not precede it.

**No processing described here should extend to identifiable patients outside a
consented research or pilot setting until R-01, R-03, R-09 are closed and R-02
and R-07 are actually enforced.**

---

## 8. Review

| | |
|---|---|
| Next review | On completion of build plan Phase 2, or on any change to the processing operations in §2 |
| Owner | Unassigned — see R-01 |
| Related | [MODEL_CARDS.md](../MODEL_CARDS.md) · [CHATBOT-PRIVACY.md](../CHATBOT-PRIVACY.md) · [GENOMICS.md](../GENOMICS.md) · [CHALLENGE_IMPLEMENTATION_PLAN.md](CHALLENGE_IMPLEMENTATION_PLAN.md) |
