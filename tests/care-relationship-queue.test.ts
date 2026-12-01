/**
 * Care relationships, with enforcement ON.
 *
 * Shadow mode showed enforcement would have stopped the reading queue: a scan
 * is assigned to a radiologist only when they sign it off, so a radiologist
 * opening a queued scan had no relationship with its patient. The
 * 'reading_queue' basis covers exactly that, and nothing wider.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { Session, TEST_USER_PREFIX, db, registerPatient, startServer, stopServer } from './helpers/server.ts';

const TIMEOUT = 120_000;

let patient: Awaited<ReturnType<typeof registerPatient>>;
let otherPatient: Awaited<ReturnType<typeof registerPatient>>;
let rad1: Session;
let rad2: Session;
let rad1Id = 0;
let doctor: Session;
let pendingScanId = 0;
let otherScanId = 0;

async function asRole(name: string, role: string) {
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
  process.env.CARE_RELATIONSHIP_ENFORCE = 'true';
  await startServer();
  patient = await registerPatient('crq-patient');
  otherPatient = await registerPatient('crq-other');
  const r1 = await asRole('crq-rad1', 'radiologist');
  rad1 = r1.session;
  rad1Id = r1.id;
  rad2 = (await asRole('crq-rad2', 'radiologist')).session;
  doctor = (await asRole('crq-doctor', 'doctor')).session;

  const pool = db();
  try {
    const a = await pool.query(
      `INSERT INTO medical_scans (patient_id, scan_type, result, status, created_at)
       VALUES ($1, 'skin', 'Processing', 'pending_manual_review', now()) RETURNING id`,
      [patient.id]
    );
    pendingScanId = a.rows[0].id;
    // A patient whose only scan has been reported by rad1.
    const b = await pool.query(
      `INSERT INTO medical_scans (patient_id, scan_type, result, status, radiologist_id, reviewed_at, created_at)
       VALUES ($1, 'skin', 'Not flagged by the model', 'completed', $2, now(), now()) RETURNING id`,
      [otherPatient.id, rad1Id]
    );
    otherScanId = b.rows[0].id;
  } finally {
    await pool.end();
  }
});

after(async () => {
  delete process.env.CARE_RELATIONSHIP_ENFORCE;
  const pool = db();
  try {
    const stale = await pool.query('SELECT id FROM users WHERE left(username, $2) = $1', [
      TEST_USER_PREFIX,
      TEST_USER_PREFIX.length,
    ]);
    const ids = stale.rows.map((r: any) => r.id);
    if (ids.length) {
      await pool.query('DELETE FROM medical_scans WHERE patient_id = ANY($1)', [ids]);
      await pool.query('UPDATE audit_events SET actor_user_id = NULL WHERE actor_user_id = ANY($1)', [ids]);
      await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    }
  } finally {
    await pool.end();
  }
  await stopServer();
});

describe('the reading queue under enforcement', { timeout: TIMEOUT }, () => {
  test('any radiologist can open a patient whose scan is waiting in the queue', async () => {
    for (const s of [rad1, rad2]) {
      const res = await s.get(`/api/patient/scans/${patient.id}`);
      assert.equal(res.status, 200, res.text.slice(0, 200));
      const image = await s.get(`/api/scans/${pendingScanId}/image`);
      assert.notEqual(image.status, 403, 'a queued scan was refused to a radiologist');
    }
  });

  test('a doctor with no appointment or assignment is still refused', async () => {
    const res = await doctor.get(`/api/patient/scans/${patient.id}`);
    assert.equal(res.status, 403, res.text.slice(0, 200));
  });

  test('once reported, the reporting radiologist keeps access and the others lose it', async () => {
    const own = await rad1.get(`/api/patient/scans/${otherPatient.id}`);
    assert.equal(own.status, 200, own.text.slice(0, 200));
    const other = await rad2.get(`/api/patient/scans/${otherPatient.id}`);
    assert.equal(other.status, 403, 'a completed scan stays open to every radiologist');
    const image = await rad2.get(`/api/scans/${otherScanId}/image`);
    assert.equal(image.status, 403);
  });
});
