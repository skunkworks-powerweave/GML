// Demo cast and data for the Goldenmile RTT + ASCEND demonstration and the
// browser E2E suite (tests/e2e). scripts/demo/up.sh runs it after migrate.ts and
// seed_all.ts, against the LOCAL demo Supabase stack (scripts/demo/supabase).
//
// It refuses to run unless both the database and Supabase Auth are on this
// machine (localhost / 127.0.0.1): it creates logins with known passwords, so
// it must never reach a real project. It runs once: a database that already has
// the demo cohort is left alone.
//
// Every account is created through the Auth admin API, exactly as /admin/users
// does, so the on_auth_user_created trigger writes the profile and the
// access-token hook issues the role; then the profile is given its role. The
// passwords go to DEMO_ACCOUNTS_FILE (workspace/demo/accounts.json, git-ignored)
// and nowhere else. The section passwords set by seed_all.ts through
// GATE_PASSWORD_* are copied there too, so the demo can open those sections.
//
// The rows below are DEMO DATA, not product decisions: the designation list,
// for one, is BQ-23's proposed default, added here as data so the forms have
// something to choose; no migration seeds it.

import "dotenv/config";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import pg from "pg";
import { createClient } from "@supabase/supabase-js";
import { poolConfig } from "../client.js";

const RTT = "00000000-0000-0000-0000-000000000101";
const ASCEND = "00000000-0000-0000-0000-000000000102";
const RTT_ALL = "00000000-0000-0000-0000-000000000201";
const DOMAIN = "demo.gml.test";

type Role = "member" | "teacher" | "observer" | "mentor" | "programme_admin" | "super_admin";
type Cast = { key: string; name: string; role: Role; persona: string; journeys: string[] };

/** The people of the demo. `key` is also the e-mail's local part. */
const CAST: Cast[] = [
  { key: "superadmin", name: "Demo Super Admin", role: "super_admin", persona: "Super admin", journeys: ["admin index and data tables", "approve an assignment", "record completion", "programme reports", "create a login"] },
  { key: "progadmin", name: "Demo Programme Admin", role: "programme_admin", persona: "Programme admin", journeys: ["enrol a participant", "staff a session", "verify consent", "request changes", "transfer a teacher", "cohort report"] },
  { key: "tsering", name: "Tsering Dolma", role: "teacher", persona: "RTT teacher (GMS Khaltsi), mentee of Dr. Anjali Bhatt", journeys: ["dashboard", "RTT phase and subjects", "My teaching", "observation cycle"] },
  { key: "anjali", name: "Dr. Anjali Bhatt", role: "mentor", persona: "Mentor of five teachers", journeys: ["mentorship pairings", "log a meeting outcome"] },
  { key: "observer", name: "Lobzang Tundup", role: "observer", persona: "Classroom observer for OBS-2026-001 to 004", journeys: ["observation cycles"] },
  { key: "stanzin", name: "Stanzin Dorjey", role: "member", persona: "ASCEND trainer for ASCEND 0.1", journeys: ["/training", "take attendance with minutes", "never on his own roster"] },
  { key: "deachen", name: "Deachen Angmo", role: "member", persona: "ASCEND assistant trainer", journeys: ["/training (read-only roster)"] },
  { key: "rinchen", name: "Rinchen Angmo", role: "teacher", persona: "RTT teacher (GHS Leh) and certified indigenous trainer", journeys: ["teacher pages plus Training", "mark RTT webinar attendance"] },
  { key: "karma", name: "Karma Yangzom", role: "member", persona: "Volunteer training observer (RTT)", journeys: ["observe Rinchen's webinar", "submit training feedback"] },
  { key: "tashi", name: "Tashi Palmo", role: "member", persona: "ASCEND participant: ZEO, Nyoma zone", journeys: ["My programmes", "upload consent", "submit an assignment", "resubmit after changes"] },
  { key: "padma", name: "Padma Lhamo", role: "teacher", persona: "Multi-role: RTT teacher (GMS Nyoma) and ASCEND participant (headmistress)", journeys: ["teacher pages plus My programmes"] },
  { key: "iqbal", name: "Prof. Iqbal Hussain", role: "mentor", persona: "Multi-role: mentor and RTT trainer", journeys: ["mentorship plus Training"] },
];

function mustBeLocal(name: string, raw: string | undefined): string {
  if (!raw) throw new Error(`${name} is not set`);
  const host = new URL(raw).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") {
    throw new Error(`${name} points at ${host}: the demo seed runs only against a local stack`);
  }
  return raw;
}

const password = () => randomBytes(12).toString("base64url");

/** A date `days` from today in IST, as YYYY-MM-DD. */
function day(days: number): string {
  const ist = new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000);
  return ist.toISOString().slice(0, 10);
}
/** `days` from today at `hhmm` IST, as a timestamp. */
function at(days: number, hhmm: string): string {
  return `${day(days)}T${hhmm}:00+05:30`;
}

export async function main(): Promise<void> {
  const dbUrl = process.env.DATABASE_URL;
  const supabaseUrl = mustBeLocal("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
  const secret = process.env.SUPABASE_SECRET_KEY;
  const out = process.env.DEMO_ACCOUNTS_FILE;
  if (!secret || !out) throw new Error("SUPABASE_SECRET_KEY and DEMO_ACCOUNTS_FILE are required");

  mustBeLocal("DATABASE_URL", dbUrl);
  // client.ts decides TLS for every connection (test_db_tls_one_config); the URL is checked local above.
  const db = new pg.Client(poolConfig());
  await db.connect();
  try {
    const seeded = await db.query(`SELECT 1 FROM cohorts WHERE programme_id = $1 AND code = 'ASCEND-0.1'`, [ASCEND]);
    if (seeded.rowCount) {
      console.log("[seed:demo] already seeded (cohort ASCEND-0.1 exists): nothing changed");
      return;
    }
    const admin = createClient(supabaseUrl, secret, { auth: { autoRefreshToken: false, persistSession: false } });

    // ── logins ─────────────────────────────────────────────────────────────
    const ids: Record<string, string> = {};
    const accounts: Array<Cast & { email: string; password: string }> = [];
    for (const c of CAST) {
      const email = `${c.key}@${DOMAIN}`;
      const pw = password();
      const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { name: c.name } });
      if (error || !data?.user) throw new Error(`createUser ${email}: ${error?.message ?? "no user"}`);
      ids[c.key] = data.user.id;
      // The trigger wrote an inactive teacher profile; this is the admin's act of giving it its role.
      await db.query(`UPDATE users SET role = $2::public.role, name = $3, active = true, updated_at = now() WHERE id = $1`, [data.user.id, c.role, c.name]);
      accounts.push({ ...c, email, password: pw });
    }

    await db.query("BEGIN");
    const one = async (q: string, p: unknown[]): Promise<string> => (await db.query(q, p)).rows[0].id as string;
    const idOf = (table: string, column: string, value: string) => one(`SELECT id FROM ${table} WHERE ${column} = $1`, [value]);

    // ── roster rows these logins own ───────────────────────────────────────
    const teacher = {
      tsering: await idOf("teachers", "full_name", "Tsering Dolma"),
      rinchen: await idOf("teachers", "full_name", "Rinchen Angmo"),
      padma: await idOf("teachers", "full_name", "Padma Lhamo"),
      fatima: await idOf("teachers", "full_name", "Fatima Bano"),
    };
    for (const k of ["tsering", "rinchen", "padma"] as const) {
      await db.query(`UPDATE teachers SET user_id = $1 WHERE id = $2`, [ids[k], teacher[k]]);
    }
    await db.query(`UPDATE mentors SET user_id = $1 WHERE name = 'Dr. Anjali Bhatt'`, [ids.anjali]);
    await db.query(`UPDATE mentors SET user_id = $1 WHERE name = 'Prof. Iqbal Hussain'`, [ids.iqbal]);
    await db.query(`UPDATE observation_cycles SET observer_id = $1 WHERE code IN ('OBS-2026-001', 'OBS-2026-002', 'OBS-2026-003', 'OBS-2026-004')`, [ids.observer]);

    // ── ASCEND: designations (demo data), cohort, participants ────────────
    const designation: Record<string, string> = {};
    for (const [i, label] of ["ZEO", "ZRP", "Principal", "Headmaster", "DIET staff", "Other"].entries()) {
      designation[label] = await one(`INSERT INTO designations (label, sequence) VALUES ($1, $2) RETURNING id`, [label, i + 1]);
    }
    const cohort = await one(
      `INSERT INTO cohorts (programme_id, code, label, starts_on, ends_on, status) VALUES ($1, 'ASCEND-0.1', 'ASCEND 0.1', $2, $3, 'running') RETURNING id`,
      [ASCEND, day(-20), day(120)],
    );
    const phase = async (programme: string, sequence: number) =>
      one(`SELECT id FROM phases WHERE programme_id = $1 AND sequence = $2`, [programme, sequence]);
    const ascendPhase1 = await phase(ASCEND, 1);
    const place = async (schoolCode: string) =>
      (
        await db.query(
          `SELECT s.id AS school, z.id AS zone, d.id AS district, d.state_id AS state
             FROM schools s JOIN zones z ON z.id = s.zone_id JOIN districts d ON d.id = z.district_id WHERE s.code = $1`,
          [schoolCode],
        )
      ).rows[0] as { school: string; zone: string; district: string; state: string };
    const nyoma = await place("GMS-NYM");
    const kargil = await place("GHS-KGL");

    const participant = {
      tashi: await one(
        `INSERT INTO ascend_participants (user_id, full_name, phone, institution_kind, institution_name, zone_id, district_id, state_id,
           designation_id, role_joined_year, expected_retirement_year, leadership_years, preferred_training_language)
         VALUES ($1, 'Tashi Palmo', '+919419100021', 'institution', 'Zonal Education Office, Nyoma', $2, $3, $4, $5, 2019, 2034, 7, 'hi') RETURNING id`,
        [ids.tashi, nyoma.zone, nyoma.district, nyoma.state, designation.ZEO],
      ),
      padma: await one(
        `INSERT INTO ascend_participants (user_id, full_name, phone, institution_kind, school_id, zone_id, district_id, state_id,
           designation_id, role_joined_year, expected_retirement_year, leadership_years, preferred_training_language)
         VALUES ($1, 'Padma Lhamo', '+919419100008', 'school', $2, $3, $4, $5, $6, 2021, 2040, 4, 'en') RETURNING id`,
        [ids.padma, nyoma.school, nyoma.zone, nyoma.district, nyoma.state, designation.Headmaster],
      ),
      // No login and no e-mail: her paper consent is the admin's to upload.
      phuntsog: await one(
        `INSERT INTO ascend_participants (full_name, phone, institution_kind, school_id, zone_id, district_id, state_id,
           designation_id, role_joined_year, expected_retirement_year, preferred_training_language)
         VALUES ('Phuntsog Wangyal', '+919419100022', 'school', $1, $2, $3, $4, $5, 2016, 2031, 'hi') RETURNING id`,
        [kargil.school, kargil.zone, kargil.district, kargil.state, designation.Principal],
      ),
    };
    const enrol = (programme: string, cohortId: string, column: "teacher_id" | "ascend_participant_id", person: string, on: string) =>
      one(
        `INSERT INTO programme_enrolments (programme_id, cohort_id, ${column}, status, enrolled_on, status_changed_at, status_changed_by_user_id)
         VALUES ($1, $2, $3, 'active', $4, now(), $5) RETURNING id`,
        [programme, cohortId, person, on, ids.progadmin],
      );
    const ascendEnrolment = {
      tashi: await enrol(ASCEND, cohort, "ascend_participant_id", participant.tashi, day(-20)),
      padma: await enrol(ASCEND, cohort, "ascend_participant_id", participant.padma, day(-20)),
      phuntsog: await enrol(ASCEND, cohort, "ascend_participant_id", participant.phuntsog, day(-18)),
    };
    // Every active teacher is enrolled in RTT-ALL by _post/024's trigger; four of them joined 200 days ago.
    await db.query(`UPDATE programme_enrolments SET enrolled_on = $1 WHERE cohort_id = $2 AND teacher_id = ANY($3::uuid[])`, [
      day(-200),
      RTT_ALL,
      (["tsering", "rinchen", "padma", "fatima"] as const).map((k) => teacher[k]),
    ]);
    await db.query(
      `INSERT INTO enrolment_phases (enrolment_id, programme_id, phase_id, status, recorded_by_user_id) VALUES ($1, $2, $3, 'in_progress', $4), ($5, $2, $3, 'in_progress', $4)`,
      [ascendEnrolment.tashi, ASCEND, ascendPhase1, ids.progadmin, ascendEnrolment.padma],
    );

    // ── sessions ───────────────────────────────────────────────────────────
    const ascendSession = (sequence: number, title: string, when: string, type: string, extra: { minutes: number; link?: string; venue?: string; status?: string }) =>
      one(
        `INSERT INTO rtt_sessions (programme_id, cohort_id, phase_id, sequence, title, scheduled_at, duration_min, type, platform, link_or_recording, venue, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [ASCEND, cohort, ascendPhase1, sequence, title, when, extra.minutes, type, extra.link ? "Google Meet" : null, extra.link ?? null, extra.venue ?? null, extra.status ?? "scheduled"],
      );
    const webinar1 = await ascendSession(1, "Webinar 1: Leading learning", at(-3, "10:00"), "webinar", { minutes: 60, link: "https://meet.google.com/demo-ascend-1", status: "held" });
    const webinar2 = await ascendSession(2, "Webinar 2: Using data for school improvement", at(5, "10:00"), "webinar", { minutes: 60, link: "https://meet.google.com/demo-ascend-2" });
    const visitDay = await ascendSession(3, "In-person day: school visits in Leh", at(12, "09:30"), "in_person", { minutes: 300, venue: "DIET Leh" });
    const subject = (name: string) => idOf("rtt_subjects", "name", name);
    const rttSession = async (subjectName: string, when: string, status = "scheduled") =>
      one(
        `INSERT INTO rtt_sessions (programme_id, rtt_subject_id, sequence, title, scheduled_at, duration_min, type, platform, link_or_recording, status)
         VALUES ($1, $2, 100, $3, $4, 60, 'webinar', 'Google Meet', $5, $6) RETURNING id`,
        [RTT, await subject(subjectName), `${subjectName}: live webinar`, when, `https://meet.google.com/demo-rtt-${subjectName.split(" ")[0]!.toLowerCase()}`, status],
      );
    const readingWebinar = await rttSession("Reading comprehension", at(-2, "15:00"), "held");
    const cpaWebinar = await rttSession("CPA in mathematics", at(4, "15:00"));
    await rttSession("Activity-based EVS", at(8, "15:00"));

    // ── certification, programme roles, session duties ─────────────────────
    const certification = await one(
      `INSERT INTO certifications (user_id, teacher_id, kind, certified_on, certified_by_user_id, certificate_number, notes)
       VALUES ($1, $2, 'indigenous_trainer', $3, $4, 'GML-IT-2026-001', 'Demo certification') RETURNING id`,
      [ids.rinchen, teacher.rinchen, day(-30), ids.superadmin],
    );
    const role = (user: string, programme: string, cohortId: string | null, staffRole: string, engagement = "staff", cert: string | null = null) =>
      one(
        `INSERT INTO programme_staff (user_id, programme_id, cohort_id, staff_role, engagement, certification_id, valid_from, assigned_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [user, programme, cohortId, staffRole, engagement, cert, day(-25), ids.progadmin],
      );
    const staff = {
      stanzin: await role(ids.stanzin, ASCEND, cohort, "trainer"),
      deachen: await role(ids.deachen, ASCEND, cohort, "assistant_trainer"),
      rinchen: await role(ids.rinchen, RTT, null, "indigenous_trainer", "staff", certification),
      karma: await role(ids.karma, RTT, null, "training_observer", "volunteer"),
      iqbal: await role(ids.iqbal, RTT, null, "trainer"),
    };
    const duty = (session: string, key: keyof typeof staff, responsibility: string) =>
      db.query(
        `INSERT INTO session_staff (rtt_session_id, programme_staff_id, user_id, responsibility, assigned_by_user_id) VALUES ($1, $2, $3, $4, $5)`,
        [session, staff[key], ids[key], responsibility, ids.progadmin],
      );
    await duty(webinar1, "stanzin", "trainer");
    await duty(webinar1, "deachen", "assistant_trainer");
    await duty(webinar2, "stanzin", "trainer");
    await duty(visitDay, "stanzin", "trainer");
    await duty(visitDay, "deachen", "assistant_trainer");
    await duty(readingWebinar, "rinchen", "trainer");
    await duty(readingWebinar, "karma", "training_observer");
    await duty(cpaWebinar, "iqbal", "trainer");

    // ── assignments ────────────────────────────────────────────────────────
    await db.query(
      `INSERT INTO assignments (programme_id, cohort_id, phase_id, kind, title, instructions, due_on, requires_review, required_for_completion, created_by_user_id)
       VALUES ($1, $2, $3, 'assignment', 'School improvement plan', $4, $5, true, true, $6),
              ($1, $2, $3, 'reflection', 'Reflection on Webinar 1', $7, $8, false, false, $6)`,
      [
        ASCEND, cohort, ascendPhase1,
        "Share your school or zone improvement plan for this term, with one goal for teaching and learning and how you will measure it each month.",
        day(14), ids.progadmin,
        "In a few lines: what will you try in your school or zone after Webinar 1?",
        day(7),
      ],
    );

    // ── mentoring: one meeting next week for Tsering's pairing ─────────────
    await db.query(
      `INSERT INTO mentor_meetings (pairing_id, scheduled_at, duration_minutes, mode, status)
       SELECT p.id, $2, 45, 'video', 'scheduled' FROM mentor_pairings p JOIN mentors m ON m.id = p.mentor_id WHERE m.name = 'Dr. Anjali Bhatt' AND p.teacher_id = $1`,
      [teacher.tsering, at(6, "16:00")],
    );
    // The pairing's counters, as the mentorship actions keep them (booked or held, not cancelled or missed).
    await db.query(
      `UPDATE mentor_pairings p SET
         meetings_count = (SELECT count(*)::int FROM mentor_meetings m WHERE m.pairing_id = p.id AND m.status NOT IN ('cancelled', 'missed')),
         last_meeting_at = (SELECT max(m.scheduled_at) FROM mentor_meetings m WHERE m.pairing_id = p.id AND m.status NOT IN ('cancelled', 'missed'))
       WHERE p.teacher_id = $1`,
      [teacher.tsering],
    );
    await db.query("COMMIT");

    // ── the accounts file (git-ignored) ────────────────────────────────────
    const gates = Object.fromEntries(
      ["observation", "mentorship", "admin"].map((slug) => [slug, process.env[`GATE_PASSWORD_${slug.toUpperCase()}`] ?? null]),
    );
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ appUrl: process.env.APP_URL ?? "http://localhost:3000", accounts, sectionPasswords: gates }, null, 2));
    console.log(`[seed:demo] ${accounts.length} logins and the demo data created; passwords written to ${out}`);
  } catch (err) {
    await db.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error("[seed:demo] failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
