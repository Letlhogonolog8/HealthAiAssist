# Security compromise procedure (POPIA section 22)

**Owner:** the Information Officer — see `docs/INFORMATION_OFFICER.md`.
**Status:** written 2026-11-30, **not yet exercised.** DPIA risk **R-09** is not
closed until this has been run once as a tabletop exercise and the gaps it
finds are fixed.

POPIA has **no materiality threshold**: if there are reasonable grounds to
believe personal information has been accessed or acquired by an unauthorised
person, it is notifiable. This platform holds special personal information —
health data, medical images and genomic data — so treat every credible
compromise as notifiable unless the assessment in step 3 shows no personal
information was reachable.

---

## Roles

| Role | Who | Does |
|---|---|---|
| Incident lead | Information Officer — Letlhogonolo Matlaela | Decides, notifies, signs off |
| Technical containment | _Proposed:_ Justice Langene (backend and cloud) | Steps 1–2 |
| Assessment and records | _Proposed:_ Mokami Johannes | Steps 3 and 6 |

Confirm the proposed names and keep contact numbers for all three somewhere
that does not depend on this system being up.

---

## 1. Contain — first hours

Stop further access first; investigate second. Use whichever levers apply:

| Situation | Action |
|---|---|
| A user or staff account is compromised | Disable the account. Ending every session at once: change `SESSION_SECRET` in Render and redeploy, which logs everyone out |
| Database credential exposed | Supabase dashboard → reset the database password → update `DATABASE_URL` in Render → redeploy |
| A third-party key exposed | Rotate it at the provider (OpenAI, Twilio, Google, SendGrid). Steps were walked through on 2026-11-26 |
| Models token exposed | Revoke `MODELS_GITHUB_TOKEN` on GitHub. It is read-only and holds no personal data, but revoke it anyway |
| Active attack on the app | Suspend the web service in Render. The database stays intact; patients lose access, which is preferable to continued exposure |

Do **not** change `ENCRYPTION_KEYS` or `DICOM_UID_SALT` as a reflex. Replacing
the first makes every encrypted record unreadable; replacing the second breaks
the link between de-identified studies. Add an encryption key with
`npm run secrets -- --rotate` only if a key itself is known to be exposed.

## 2. Preserve evidence — before anything else changes

- Export `audit_events` for the incident window first. It records actor, role,
  action, route, status and time, and deliberately no clinical content, so the
  export can be shared with investigators.
- Keep the Render and Supabase logs for the window. Download them; provider
  retention is limited.
- Note in the incident log (step 6) every action taken in step 1, with times.

## 3. Assess — within 24 hours (internal target)

Answer, in writing:

1. **What** categories were reachable? Use the data inventory in `docs/DPIA.md`
   §2: account and contact details, medical scans and results, genomic data,
   consents, chat messages, emergency contacts.
2. **Whose**? Count the data subjects, and identify them.
3. **How**, and is it still possible?
4. **Was it acquired**, or only exposed? Uncertain counts as acquired.
5. **Operators involved?** Supabase (database), Render (hosting), OpenAI
   (assistant, under consent), Twilio (SMS), Google (Calendar, scan storage),
   SendGrid (email, if configured). An operator that finds a compromise must
   tell us immediately (s21(2)); we must ask each relevant one what it knows.

## 4. Notify the Information Regulator — as soon as reasonably possible

The Act's wording is "as soon as reasonably possible after the discovery".
There is no fixed number of hours. **Internal target: within 72 hours of
discovery**, sooner if the facts are clear.

- **How:** through the Regulator's eServices portal,
  `https://eservices.inforegulator.org.za`. Notifications have been required
  through the portal since 1 April 2025 *(from the Regulator's POPIA page
  summary; confirm against the official guide, "Guidelines on completing a
  Security Compromise Notification into Section 22 POPIA", on
  inforegulator.org.za)*.
- The Information Officer files it from their registered profile, which is
  another reason registration (R-01) has to happen first.

Delay is permitted **only** if a body responsible for investigating offences,
or the Regulator, determines that notification would impede a criminal
investigation (s22(3)). Record who made that determination and when.

## 5. Notify the affected data subjects

At the same time as the Regulator, unless s22(3) applies. Method (s22(4)):
email to the address on the account is the default, and a prominent notice on
the site if contact details are themselves in doubt.

The notice must give enough for a person to protect themselves (s22(5)):

1. What happened and the **possible consequences** for them
2. **What we have done** and will do about it
3. **What they should do**, concretely (e.g. watch for phishing citing their
   scan, change passwords reused elsewhere)
4. **Who did it**, if known

Write it in plain language, with no reassurance the facts do not support. For
genomic data, say plainly that it cannot be changed and may implicate
relatives.

## 6. Record

Every incident is logged, notifiable or not:

| Field | |
|---|---|
| Discovered (date, time, by whom) | |
| What happened | |
| Categories and number of data subjects | |
| Containment actions and times | |
| Regulator notified (date, eServices reference) | |
| Data subjects notified (date, method, count) | |
| Delay under s22(3)? (who determined it, when) | |
| Root cause | |
| Fixes, with commits | |
| Closed (date) | |

## 7. Review — within two weeks

Fix the cause, add a test or alert that would have caught it (`ops/alerts.yml`),
and update this procedure with whatever it got wrong.

---

**Sources** (read 2026-11-30): `https://inforegulator.org.za/popia/` and the
eServices portal. The Regulator's two security compromise guides could not be
read in that check; confirm the form and its required fields against them
before the first real use. Section references are to the Protection of
Personal Information Act 4 of 2013. This is an operating procedure, not legal
advice.
