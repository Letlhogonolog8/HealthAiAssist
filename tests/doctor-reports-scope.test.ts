/**
 * A doctor's reports are their patients' reports, and a doctor cannot sign a
 * scan off around the radiologist.
 *
 * Until 2026-12-02:
 *   - /api/doctor/reports/pending returned every pending scan in the system,
 *     with its model result, to every doctor;
 *   - /api/doctor/reports filtered on medical_scans.doctor_id, which almost
 *     nothing writes, so it was empty for real patients;
 *   - POST /api/doctor/reports/:id/approve set any scan to 'completed' with no
 *     findings, reviewer or assessment;
 *   - a patient could book a "radiologist", which created an appointment no
 *     one saw and a care relationship nobody intended.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { Session, TEST_USER_PREFIX, db, registerPatient, startServer, stopServer } from './helpers/server.ts';

const TIMEOUT = 120_000;

let mine: Awaited<ReturnType<typeof registerPatient>>;
let notMine: Awaited<ReturnType<typeof registerPatient>>;
let doctor: Session;
let doctorId = 0;
let radiologistId = 0;
let minePending = 0;
let mineReported = 0;
let notMinePending = 0;

async function staff(name: string, role: string) {
  const u = await registerPatient(name);
  const pool = db();
  try {
    await pool.query('UPDATE users SET role = $1 WHERE id = $2', [role, u.id]);
  } finally {
    await pool.end();
  }
  const s = new Session();
  const res = await s.post('/api/auth/login', { username: u.username, password: 'Passw0rd!23' });
  assert.equal(res.status, 200, res.text.slice(0, 200));
  return { session: s, id: u.id };
}

before(async () => {
  await startServer();
  mine = await registerPatient('drs-mine');
  notMine = await registerPatient('drs-other');
  const d = await staff('drs-doctor', 'doctor');
  doctor = d.session;
  doctorId = d.id;
  radiologistId = (await staff('drs-rad', 'radiologist')).id;

  const pool = db();
  try {
    await pool.query(
      `INSERT INTO appointments (patient_id, doctor_id, appointment_date, appointment_time, type, status)
       VALUES ($1, $2, now() + interval '2 days', '10:00', 'Consultation', 'scheduled')`,
      [mine.id, doctorId]
    );
    const scan = (patientId: number, extra = '') =>
      pool.query(
        `INSERT INTO medical_scans (patient_id, scan_type, result, ai_confidence, triage_level,
                                    predicted_positive, model_version, status, created_at ${extra ? ', ' + extra.split('=')[0] : ''})
         VALUES ($1, 'skin', 'Melanoma/Skin Cancer detected - high risk', '88%', 'high', true,
                 'skin-v1', 'pending', now() ${extra ? ', ' + extra.split('=')[1] : ''})
         RETURNING id`,
        [patientId]
      );
    minePending = (await scan(mine.id)).rows[0].id;
    notMinePending = (await scan(notMine.id)).rows[0].id;
    mineReported = (
      await pool.query(
        `INSERT INTO medical_scans (patient_id, scan_type, result, ai_confidence, triage_level, predicted_positive,
                                    model_version, status, findings, recommendations, radiologist_id,
                                    ai_agreement, reviewed_at, created_at)
         VALUES ($1, 'skin', 'Flagged for priority review', '90%', 'high', true, 'skin-v1', 'completed',
                 'Atypical naevus.', 'Excision.', $2, 'agree', now(), now() - interval '1 day')
         RETURNING id`,
        [mine.id, radiologistId]
      )
    ).rows[0].id;
  } finally {
    await pool.end();
  }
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
      await pool.query('DELETE FROM notifications WHERE recipient_id = ANY($1) OR actor_id = ANY($1)', [ids]);
      await pool.query('UPDATE audit_events SET actor_user_id = NULL WHERE actor_user_id = ANY($1)', [ids]);
      await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    }
  } finally {
    await pool.end();
  }
  await stopServer();
});

describe("a doctor's reports", { timeout: TIMEOUT }, () => {
  test("pending reports are this doctor's patients only", async () => {
    const res = await doctor.get('/api/doctor/reports/pending');
    assert.equal(res.status, 200, res.text.slice(0, 200));
    const ids = res.json.map((r: any) => r.id);
    assert.ok(ids.includes(minePending), 'my patient’s pending scan is missing');
    assert.ok(!ids.includes(notMinePending), 'another patient’s scan was served to this doctor');
    assert.ok(!ids.includes(mineReported), 'a reported scan is not pending');
  });

  test('the report list holds my patients’ scans, reported or not, and words the model neutrally', async () => {
    const res = await doctor.get('/api/doctor/reports');
    assert.equal(res.status, 200, res.text.slice(0, 200));
    const ids = res.json.map((r: any) => r.id);
    assert.ok(ids.includes(minePending) && ids.includes(mineReported));
    assert.ok(!ids.includes(notMinePending));
    assert.doesNotMatch(JSON.stringify(res.json), /cancer detected/i);

    const reported = res.json.find((r: any) => r.id === mineReported);
    assert.equal(reported.findings, 'Atypical naevus.', "the radiologist's findings");
    assert.equal(reported.aiAgreement, 'agree');
    const pending = res.json.find((r: any) => r.id === minePending);
    assert.equal(pending.findings, null, 'no findings before a clinician has written any');
    assert.equal(pending.preAnalysis, 'Flagged for priority review');
  });

  test("the doctor's counters count the panel's scans, and only theirs", async () => {
    // They counted medical_scans.doctor_id, which almost nothing writes, so
    // both read 0 for real patients. This panel has one unreported scan, high
    // triage; the other patient's identical scan must not be counted.
    const res = await doctor.get('/api/doctor/stats');
    assert.equal(res.status, 200, res.text.slice(0, 200));
    assert.equal(res.json.pendingReports, 1);
    assert.equal(res.json.criticalCases, 1);
  });

  test('a doctor cannot mark a scan reviewed around the radiologist', async () => {
    const res = await doctor.post(`/api/doctor/reports/${minePending}/approve`, {});
    assert.notEqual(res.status, 200, 'the approve route still exists');
    const pool = db();
    try {
      const { rows } = await pool.query('SELECT status FROM medical_scans WHERE id = $1', [minePending]);
      assert.equal(rows[0].status, 'pending');
    } finally {
      await pool.end();
    }
  });
});

describe('booking', { timeout: TIMEOUT }, () => {
  test('a patient cannot book a radiologist', async () => {
    const date = new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10);
    const res = await mine.session.post('/api/patient/appointments', {
      doctorId: radiologistId,
      appointmentDate: date,
      appointmentTime: '11:00',
      type: 'Consultation',
    });
    assert.equal(res.status, 404, res.text.slice(0, 200));
  });
});
