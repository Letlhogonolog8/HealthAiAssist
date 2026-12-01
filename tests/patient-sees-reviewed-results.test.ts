/**
 * Clinician in the loop, as seen from the patient's side.
 *
 * Until 2026-12-01 a patient was shown the model's call the moment it was
 * made: the upload screen rendered "Melanoma/Skin Cancer Cancer" and the
 * patient's scan list carried the raw result, confidence and triage level.
 * Two unused routes also let a patient write scan rows directly: POST
 * /api/scans (any content, any patient) and PATCH /api/scans/:id (including
 * status 'completed' and findings — a forged clinical review).
 *
 * Also covers the admin's view of MFA enrolment, which is what decides
 * whether MFA_ENFORCE can be switched on without locking staff out.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { Session, TEST_USER_PREFIX, db, registerPatient, startServer, stopServer } from './helpers/server.ts';

const TIMEOUT = 120_000;
const MODEL_FIELDS = ['aiConfidence', 'predictedPositive', 'triageLevel', 'modelVersion', 'aiAgreement', 'clinicianTriageLevel'];

let patient: Awaited<ReturnType<typeof registerPatient>>;
let doctor: Awaited<ReturnType<typeof registerPatient>>;
let admin: Awaited<ReturnType<typeof registerPatient>>;
let doctorSession: Session;
let adminSession: Session;
let pendingId = 0;
let reviewedId = 0;

async function loginAs(user: { username: string }): Promise<Session> {
  const s = new Session();
  const res = await s.post('/api/auth/login', { username: user.username, password: 'Passw0rd!23' });
  assert.equal(res.status, 200, res.text.slice(0, 200));
  return s;
}

before(async () => {
  await startServer();
  patient = await registerPatient('seen-patient');
  doctor = await registerPatient('seen-doctor');
  admin = await registerPatient('seen-admin');

  const pool = db();
  try {
    await pool.query('UPDATE users SET role = $1 WHERE id = $2', ['doctor', doctor.id]);
    await pool.query('UPDATE users SET role = $1 WHERE id = $2', ['admin', admin.id]);
    // The doctor is treating this patient, so the history is theirs to read
    // whether or not care-relationship enforcement is on.
    await pool.query(
      `INSERT INTO appointments (patient_id, doctor_id, appointment_date, appointment_time, type, status)
       VALUES ($1, $2, now() + interval '1 day', '09:00', 'Consultation', 'scheduled')`,
      [patient.id, doctor.id]
    );
    const p = await pool.query(
      `INSERT INTO medical_scans (patient_id, scan_type, result, ai_confidence, triage_level,
                                  predicted_positive, model_version, status, created_at)
       VALUES ($1, 'skin', 'Flagged for priority review', '93%', 'high', true, 'skin-v1', 'pending', now())
       RETURNING id`,
      [patient.id]
    );
    pendingId = p.rows[0].id;
    const r = await pool.query(
      `INSERT INTO medical_scans (patient_id, scan_type, result, ai_confidence, triage_level,
                                  predicted_positive, model_version, status, findings, recommendations,
                                  ai_agreement, reviewed_at, created_at)
       VALUES ($1, 'skin', 'Not flagged by the model', '71%', 'low', false, 'skin-v1', 'completed',
               'Benign naevus.', 'Routine surveillance.', 'agree', now(), now() - interval '1 day')
       RETURNING id`,
      [patient.id]
    );
    reviewedId = r.rows[0].id;
  } finally {
    await pool.end();
  }
  doctorSession = await loginAs(doctor);
  adminSession = await loginAs(admin);
});

after(async () => {
  const pool = db();
  try {
    const stale = await pool.query('SELECT id FROM users WHERE left(username, $2) = $1', [
      TEST_USER_PREFIX,
      TEST_USER_PREFIX.length,
    ]);
    const ids = stale.rows.map((r: any) => r.id);
    if (ids.length) {
      await pool.query('DELETE FROM medical_scans WHERE patient_id = ANY($1)', [ids]);
      await pool.query('DELETE FROM appointments WHERE patient_id = ANY($1) OR doctor_id = ANY($1)', [ids]);
      await pool.query('UPDATE audit_events SET actor_user_id = NULL WHERE actor_user_id = ANY($1)', [ids]);
      await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    }
  } finally {
    await pool.end();
  }
  await stopServer();
});

describe('a patient sees reviewed results only', { timeout: TIMEOUT }, () => {
  test('their scan list carries no model output', async () => {
    const res = await patient.session.get('/api/scans');
    assert.equal(res.status, 200, res.text.slice(0, 200));
    for (const scan of res.json) {
      for (const field of MODEL_FIELDS) {
        assert.ok(!(field in scan), `${field} reached the patient on scan ${scan.id}`);
      }
      assert.doesNotMatch(JSON.stringify(scan), /Flagged|cancer|93%/i, 'the model call leaked in prose');
    }
  });

  test('an unreviewed scan says so and shows no findings', async () => {
    const res = await patient.session.get('/api/scans');
    const pending = res.json.find((s: any) => s.id === pendingId);
    assert.equal(pending.awaitingClinicianReview, true);
    assert.equal(pending.result, 'Awaiting clinician review');
    assert.equal(pending.findings, null);
  });

  test("a reviewed scan shows the clinician's words", async () => {
    const res = await patient.session.get('/api/scans');
    const reviewed = res.json.find((s: any) => s.id === reviewedId);
    assert.equal(reviewed.awaitingClinicianReview, false);
    assert.equal(reviewed.findings, 'Benign naevus.');
    assert.equal(reviewed.recommendations, 'Routine surveillance.');
  });

  test('the per-patient history route applies the same rule to a patient', async () => {
    const res = await patient.session.get(`/api/patient/scans/${patient.id}`);
    assert.equal(res.status, 200, res.text.slice(0, 200));
    for (const scan of res.json) {
      for (const field of MODEL_FIELDS) assert.ok(!(field in scan), `${field} reached the patient`);
    }
  });

  test('a clinician reading the same history sees the pre-analysis and the review', async () => {
    const res = await doctorSession.get(`/api/patient/scans/${patient.id}`);
    assert.equal(res.status, 200, res.text.slice(0, 200));
    const pending = res.json.find((s: any) => s.id === pendingId);
    const reviewed = res.json.find((s: any) => s.id === reviewedId);
    assert.equal(pending.preAnalysis, 'Flagged for priority review');
    assert.equal(pending.status, 'pending', 'an unreviewed scan is not completed');
    assert.equal(reviewed.status, 'completed');
    assert.equal(reviewed.aiAgreement, 'agree');
    assert.equal(reviewed.findings, 'Benign naevus.');
  });
});

describe('a patient cannot write scan rows directly', { timeout: TIMEOUT }, () => {
  test('POST /api/scans is gone', async () => {
    const res = await patient.session.post('/api/scans', {
      patientId: patient.id,
      scanType: 'skin',
      result: 'Normal',
      status: 'completed',
    });
    assert.notEqual(res.status, 200, 'a patient created a scan row');
    assert.notEqual(res.status, 201, 'a patient created a scan row');
  });

  test('PATCH /api/scans/:id is gone, and the scan is unchanged', async () => {
    const res = await patient.session.patch(`/api/scans/${pendingId}`, {
      status: 'completed',
      findings: 'All clear.',
    });
    assert.notEqual(res.status, 200, 'a patient edited their own scan');
    const pool = db();
    try {
      const { rows } = await pool.query('SELECT status, findings FROM medical_scans WHERE id = $1', [pendingId]);
      assert.equal(rows[0].status, 'pending');
      assert.ok(!rows[0].findings, 'findings were written by the patient');
    } finally {
      await pool.end();
    }
  });
});

describe('the admin can see MFA enrolment before enforcing it', { timeout: TIMEOUT }, () => {
  test('each user carries mfaEnabled, and the metrics count staff enrolment', async () => {
    const pool = db();
    try {
      await pool.query('UPDATE users SET mfa_enabled = true WHERE id = $1', [doctor.id]);
    } finally {
      await pool.end();
    }
    const users = await adminSession.get('/api/admin/users');
    assert.equal(users.status, 200, users.text.slice(0, 200));
    const listed = (users.json.users ?? users.json).find((u: any) => u.id === doctor.id);
    assert.equal(listed.mfaEnabled, true);

    const metrics = await adminSession.get('/api/admin/users/metrics');
    assert.equal(metrics.status, 200, metrics.text.slice(0, 200));
    assert.equal(typeof metrics.json.staffTotal, 'number');
    assert.equal(typeof metrics.json.staffMfaEnrolled, 'number');
    assert.ok(metrics.json.staffMfaEnrolled >= 1, 'the enrolled doctor was not counted');
    assert.ok(metrics.json.staffMfaEnrolled <= metrics.json.staffTotal);
    assert.equal(typeof metrics.json.mfaEnforced, 'boolean');
  });
});
