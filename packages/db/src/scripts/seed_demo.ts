// Demo cast and data for the Goldenmile RTT + ASCEND demonstration and the
// browser E2E suite (tests/e2e). scripts/demo/up.sh runs it after migrate.ts and
// seed_all.ts, against the LOCAL demo Supabase stack (scripts/demo/supabase).
//
// It refuses to run unless both the database and Supabase Auth are on this
// machine (localhost / 127.0.0.1): it creates logins with known passwords, so
// it must never reach a real project. It runs once: a database that already has
// the demo cohort is left alone (a stack seeded by an older version of this file
// needs `up.sh --reset` to get the newer demo data).
//
// Every account is created through the Auth admin API, exactly as /admin/users
// does, so the on_auth_user_created trigger writes the profile and the
// access-token hook issues the role; then the profile is given its role. The
// passwords go to DEMO_ACCOUNTS_FILE (workspace/demo/accounts.json, git-ignored)
// and nowhere else. The section passwords set by seed_all.ts through
// GATE_PASSWORD_* are copied there too, so the demo can open those sections.
//
// The rows below are DEMO DATA, not product decisions: the two closing rules,
// for one, are examples left inactive for an administrator to turn on; no
// migration seeds a rule. Every row respects the catalog invariants, so
// catalog-check.ts reports none broken on a freshly seeded demo stack.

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
// `locked`: the login is refused at sign-in by design (every programme role revoked).
type Cast = { key: string; name: string; role: Role; persona: string; journeys: string[]; locked?: true };

/** The people of the demo. `key` is also the e-mail's local part. */
const CAST: Cast[] = [
  { key: "superadmin", name: "Demo Super Admin", role: "super_admin", persona: "Super admin", journeys: ["admin index and data tables", "approve an assignment", "record completion", "programme reports", "create a login"] },
  { key: "progadmin", name: "Demo Programme Admin", role: "programme_admin", persona: "Programme admin", journeys: ["enrol a participant", "staff a session", "verify consent", "request changes", "transfer a teacher", "cohort report"] },
  { key: "tsering", name: "Tsering Dolma", role: "teacher", persona: "RTT teacher (GMS Khaltsi), mentee of Dr. Anjali Bhatt", journeys: ["dashboard", "RTT phase and subjects", "My teaching", "observation cycle"] },
  { key: "anjali", name: "Dr. Anjali Bhatt", role: "mentor", persona: "Mentor of five teachers", journeys: ["mentorship pairings", "log a meeting outcome"] },
  { key: "observer", name: "Lobzang Tundup", role: "observer", persona: "Classroom observer for OBS-2026-001 to 004", journeys: ["observation cycles"] },
  { key: "stanzin", name: "Stanzin Dorjey", role: "member", persona: "ASCEND trainer for ASCEND 0.1", journeys: ["/training", "view attendance (read-only)", "review ASCEND submissions", "never on his own roster"] },
  { key: "deachen", name: "Deachen Angmo", role: "member", persona: "ASCEND assistant trainer", journeys: ["/training (read-only roster)"] },
  { key: "rinchen", name: "Rinchen Angmo", role: "teacher", persona: "RTT teacher (GHS Leh) and certified indigenous trainer", journeys: ["teacher pages plus Training", "view RTT webinar attendance (read-only)"] },
  { key: "karma", name: "Karma Yangzom", role: "member", persona: "Volunteer training observer (RTT)", journeys: ["observe Rinchen's webinar", "submit training feedback"] },
  { key: "tashi", name: "Tashi Palmo", role: "member", persona: "ASCEND participant: ZEO, Nyoma zone", journeys: ["My programmes", "upload consent", "submit an assignment", "resubmit after changes"] },
  { key: "padma", name: "Padma Lhamo", role: "teacher", persona: "Multi-role: RTT teacher (GMS Nyoma) and ASCEND participant (headmistress)", journeys: ["teacher pages plus My programmes"] },
  { key: "iqbal", name: "Prof. Iqbal Hussain", role: "mentor", persona: "Multi-role: mentor and RTT trainer", journeys: ["mentorship plus Training"] },
  { key: "dawa", name: "Dawa Chondol", role: "teacher", persona: "Teacher whose record is closed but who is an RTT trainer: a kept login", journeys: ["Home, Inbox and Settings plus Training; no teacher pages", "trainer on the Activity-based EVS webinar"] },
  { key: "nawang", name: "Nawang Gyalson", role: "member", persona: "Member whose only programme role was revoked: a locked login", journeys: ["sign-in is refused"], locked: true },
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
    // dawa's record is closed: inserted inactive, so _post/024 gives her no RTT enrolment. Her RTT trainer role below keeps her login.
    await db.query(
      `INSERT INTO teachers (user_id, school_id, full_name, phone, active) VALUES ($1, (SELECT id FROM schools WHERE code = 'GPS-CHU'), 'Dawa Chondol', '+91 9419100011', false)`,
      [ids.dawa],
    );
    await db.query(`UPDATE mentors SET user_id = $1 WHERE name = 'Dr. Anjali Bhatt'`, [ids.anjali]);
    await db.query(`UPDATE mentors SET user_id = $1 WHERE name = 'Prof. Iqbal Hussain'`, [ids.iqbal]);
    await db.query(`UPDATE observation_cycles SET observer_id = $1 WHERE code IN ('OBS-2026-001', 'OBS-2026-002', 'OBS-2026-003', 'OBS-2026-004')`, [ids.observer]);

    // ── ASCEND: cohort, participants (designation is free text, AP-H) ─────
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
    const leh = await place("GHS-LEH");

    const participant = {
      tashi: await one(
        `INSERT INTO ascend_participants (user_id, full_name, phone, institution_kind, institution_name, zone_id, district_id, state_id,
           designation, role_joined_year, expected_retirement_year, leadership_years, preferred_training_language)
         VALUES ($1, 'Tashi Palmo', '+919419100021', 'institution', 'Zonal Education Office, Nyoma', $2, $3, $4, 'ZEO', 2019, 2034, 7, 'hi') RETURNING id`,
        [ids.tashi, nyoma.zone, nyoma.district, nyoma.state],
      ),
      padma: await one(
        `INSERT INTO ascend_participants (user_id, full_name, phone, institution_kind, school_id, zone_id, district_id, state_id,
           designation, role_joined_year, expected_retirement_year, leadership_years, preferred_training_language)
         VALUES ($1, 'Padma Lhamo', '+919419100008', 'school', $2, $3, $4, $5, 'Headmaster', 2021, 2040, 4, 'en') RETURNING id`,
        [ids.padma, nyoma.school, nyoma.zone, nyoma.district, nyoma.state],
      ),
      // No login and no e-mail: her paper consent is the admin's to upload.
      phuntsog: await one(
        `INSERT INTO ascend_participants (full_name, phone, institution_kind, school_id, zone_id, district_id, state_id,
           designation, role_joined_year, expected_retirement_year, preferred_training_language)
         VALUES ('Phuntsog Wangyal', '+919419100022', 'school', $1, $2, $3, $4, 'Principal', 2016, 2031, 'hi') RETURNING id`,
        [kargil.school, kargil.zone, kargil.district, kargil.state],
      ),
      // No login either: she is the participant of cohort demo B below.
      sonam: await one(
        `INSERT INTO ascend_participants (full_name, phone, institution_kind, school_id, zone_id, district_id, state_id,
           designation, role_joined_year, expected_retirement_year, preferred_training_language)
         VALUES ('Sonam Dolkar', '+919419100023', 'school', $1, $2, $3, $4, 'Headmaster', 2018, 2036, 'en') RETURNING id`,
        [leh.school, leh.zone, leh.district, leh.state],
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
    const ascendSession = (cohortId: string, sequence: number, title: string, when: string, type: string, extra: { minutes: number; link?: string; venue?: string; status?: string }) =>
      one(
        `INSERT INTO rtt_sessions (programme_id, cohort_id, phase_id, sequence, title, scheduled_at, duration_min, type, platform, link_or_recording, venue, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [ASCEND, cohortId, ascendPhase1, sequence, title, when, extra.minutes, type, extra.link ? "Google Meet" : null, extra.link ?? null, extra.venue ?? null, extra.status ?? "scheduled"],
      );
    const webinar1 = await ascendSession(cohort, 1, "Webinar 1: Leading learning", at(-3, "10:00"), "webinar", { minutes: 60, link: "https://meet.google.com/demo-ascend-1", status: "held" });
    const webinar2 = await ascendSession(cohort, 2, "Webinar 2: Using data for school improvement", at(5, "10:00"), "webinar", { minutes: 60, link: "https://meet.google.com/demo-ascend-2" });
    const visitDay = await ascendSession(cohort, 3, "In-person day: school visits in Leh", at(12, "09:30"), "in_person", { minutes: 300, venue: "DIET Leh" });
    const subject = (name: string) => idOf("rtt_subjects", "name", name);
    const rttSession = async (subjectName: string, when: string, status = "scheduled") =>
      one(
        `INSERT INTO rtt_sessions (programme_id, rtt_subject_id, sequence, title, scheduled_at, duration_min, type, platform, link_or_recording, status)
         VALUES ($1, $2, 100, $3, $4, 60, 'webinar', 'Google Meet', $5, $6) RETURNING id`,
        [RTT, await subject(subjectName), `${subjectName}: live webinar`, when, `https://meet.google.com/demo-rtt-${subjectName.split(" ")[0]!.toLowerCase()}`, status],
      );
    const readingWebinar = await rttSession("Reading comprehension", at(-2, "15:00"), "held");
    const cpaWebinar = await rttSession("CPA in mathematics", at(4, "15:00"));
    const evsWebinar = await rttSession("Activity-based EVS", at(8, "15:00"));

    // A subject taught in the Drass zone only, with one held webinar where Fatima Bano (GMS Drass, no login)
    // was marked present: after her transfer to Kargil it is learning kept from the earlier posting (AP-B).
    const drass = await place("GMS-DRS");
    await db.query(
      `INSERT INTO rtt_subjects (term_id, name, code, active, zone_id)
       VALUES ((SELECT term_id FROM rtt_subjects WHERE name = 'Reading comprehension'), 'Multigrade teaching in Drass', 'RTT-MG-DRS', true, $1)`,
      [drass.zone],
    );
    const drassWebinar = await rttSession("Multigrade teaching in Drass", at(-6, "11:00"), "held");
    await db.query(
      `INSERT INTO rtt_attendance (rtt_session_id, teacher_id, status, marked_by_user_id, marked_at, minutes_attended) VALUES ($1, $2, 'present', $3, $4, 60)`,
      [drassWebinar, teacher.fatima, ids.progadmin, at(-6, "12:15")],
    );

    // ── RTT learning material: Reading comprehension ───────────────────────
    // The base seed writes none, so Rinchen's Session material and Tsering's subject page, My RTT
    // progress and quiz were empty. These are the rows the RTT Modules, RTT Lessons and RTT
    // Readings tables and /admin/quizzes write: a reading is a link (admin/entities/rtt-readings.ts),
    // the quiz is live with its questions, as the quiz editor leaves it. No progress or quiz
    // results: nobody has done anything yet, and none counts as a teacher's RTT evidence.
    const readingSubject = await subject("Reading comprehension");
    const readingModule = await one(
      `INSERT INTO rtt_modules (rtt_subject_id, sequence, title, description, learning_objectives) VALUES ($1, 1, $2, $3, $4) RETURNING id`,
      [
        readingSubject,
        "Reading for meaning in Classes 3 to 5",
        "Moving from reading the words aloud to understanding the passage, when English is the children's second or third language.",
        "Plan a short talk before reading, in the children's home language.\nAsk questions that need thinking, not only finding a word.\nUse a retelling to see what a child has understood.",
      ],
    );
    await db.query(`INSERT INTO rtt_lessons (rtt_module_id, sequence, title, body_md) VALUES ($1, 1, $2, $3), ($1, 2, $4, $5)`, [
      readingModule,
      "Talk before you read",
      "Before the children open the book, talk for five minutes about the topic of the passage: the apricot harvest, a yak on the summer pasture, a winter journey over the pass. Let them answer in Ladakhi, Hindi or English. Write three new English words on the board and ask what each is called at home.\n\nChildren who already know what a passage is about understand far more of it.",
      "Retell it in your own words",
      "After reading, ask the children in pairs to retell the passage to each other in any language, then to share one sentence in English with the class.\n\nListen for two things: do they tell the events in order, and do they say who did what? A child who retells the story well in Ladakhi has understood it, even while her English is still growing.",
    ]);
    await db.query(`INSERT INTO rtt_readings (rtt_subject_id, sequence, title, external_url) VALUES ($1, 1, $2, $3)`, [
      readingSubject,
      "Reading comprehension: an overview (Wikipedia)",
      "https://en.wikipedia.org/wiki/Reading_comprehension",
    ]);
    const readingQuiz = await one(
      `INSERT INTO quizzes (slug, title, rtt_subject_id, pass_threshold, active) VALUES ('reading-comprehension-check', $1, $2, 60, true) RETURNING id`,
      ["Reading comprehension: check your understanding", readingSubject],
    );
    const questions: Array<[prompt: string, options: string[], correctIndex: number, explanation: string]> = [
      [
        "A Class 4 passage is about the apricot harvest. What is the most useful thing to do before the children open the book?",
        [
          "Ask them to copy the passage into their notebooks",
          "Talk for a few minutes, in their home language too, about what they already know of the harvest",
          "Read the passage aloud twice without stopping",
          "Give a spelling test on the new words",
        ],
        1,
        "Children who already know what a passage is about understand far more of it. Talking first, in Ladakhi, Hindi or English, builds that knowledge.",
      ],
      [
        "Which question checks understanding, not only memory?",
        [
          "What was the name of the girl in the story?",
          "How many yaks were in the field?",
          "Why do you think the shepherd went back for the lamb?",
          "Which word comes after 'mountain' in line 3?",
        ],
        2,
        "A why-question asks the child to think about the passage. The others can be answered by finding one word.",
      ],
      [
        "After reading, a child retells the story well in Ladakhi but cannot yet say it in English. What does this tell you?",
        [
          "She has understood the story; her spoken English is still growing",
          "She has not understood the story",
          "She should read it aloud again until she can retell it in English",
          "The passage was too easy for her",
        ],
        0,
        "Understanding a text and speaking English are different skills. A good retelling in any language shows that she understood.",
      ],
      [
        "Classes 3 and 5 share one room. Which plan keeps both groups thinking about the same passage?",
        [
          "Class 5 reads silently while Class 3 waits",
          "The teacher reads aloud and no one answers questions",
          "Class 3 copies the new words from the board for the whole period",
          "Class 3 answers who and what questions; Class 5 answers why and what next questions",
        ],
        3,
        "One passage with questions at two levels keeps every child working on meaning, as a multigrade school needs.",
      ],
    ];
    for (const [i, [prompt, options, correctIndex, explanation]] of questions.entries()) {
      // options is jsonb: sent as JSON text, since pg would send a JS array as a Postgres array.
      await db.query(
        `INSERT INTO quiz_questions (quiz_id, sequence, prompt, options, correct_index, explanation) VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
        [readingQuiz, i + 1, prompt, JSON.stringify(options), correctIndex, explanation],
      );
    }

    // ── certification, programme roles, session duties ─────────────────────
    const certification = await one(
      `INSERT INTO certifications (user_id, teacher_id, kind, certified_on, certified_by_user_id, certificate_number, notes)
       VALUES ($1, $2, 'indigenous_trainer', $3, $4, 'GML-IT-2026-001', 'Demo certification') RETURNING id`,
      [ids.rinchen, teacher.rinchen, day(-30), ids.superadmin],
    );
    const role = (user: string, programme: string, cohortId: string | null, staffRole: string, engagement = "staff", cert: string | null = null, reviews = false) =>
      one(
        `INSERT INTO programme_staff (user_id, programme_id, cohort_id, staff_role, engagement, certification_id, reviews_submissions, valid_from, assigned_by_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [user, programme, cohortId, staffRole, engagement, cert, reviews, day(-25), ids.progadmin],
      );
    // Only stanzin reviews ASCEND submissions (AP-E); iqbal and rinchen stay false, so the demo shows the flag decides.
    const staff = {
      stanzin: await role(ids.stanzin, ASCEND, cohort, "trainer", "staff", null, true),
      deachen: await role(ids.deachen, ASCEND, cohort, "assistant_trainer"),
      rinchen: await role(ids.rinchen, RTT, null, "indigenous_trainer", "staff", certification),
      karma: await role(ids.karma, RTT, null, "training_observer", "volunteer"),
      iqbal: await role(ids.iqbal, RTT, null, "trainer"),
      dawa: await role(ids.dawa, RTT, null, "trainer"),
    };
    // nawang held a role and an administrator revoked it: with no other role, her login is locked (BQ-20).
    const nawangRole = await role(ids.nawang, ASCEND, cohort, "support");
    await db.query(
      `UPDATE programme_staff SET revoked_at = now(), revoked_by_user_id = $2, revoke_reason = 'Left the training team', updated_at = now() WHERE id = $1`,
      [nawangRole, ids.progadmin],
    );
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
    await duty(evsWebinar, "dawa", "trainer");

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

    // ── completion rules (AP-J) ────────────────────────────────────────────
    // Closing rules at 80%, left INACTIVE: nothing completes until an administrator turns one on
    // (the E2E does). Each rule is its cohort's, and lists only what is in that cohort.
    const closingRule = (cohortId: string, label: string) =>
      one(
        `INSERT INTO completion_rules (programme_id, cohort_id, label, closes_enrolment, min_attendance_pct, active, created_by_user_id)
         VALUES ($1, $2, $3, true, 80, false, $4) RETURNING id`,
        [ASCEND, cohortId, label, ids.progadmin],
      );
    const requires = (ruleId: string, column: "phase_id" | "rtt_session_id" | "assignment_id", item: string) =>
      db.query(`INSERT INTO completion_rule_items (rule_id, programme_id, ${column}) VALUES ($1, $2, $3)`, [ruleId, ASCEND, item]);

    const ascendRule = await closingRule(cohort, "ASCEND 0.1 completion");
    await requires(ascendRule, "phase_id", ascendPhase1);
    await requires(ascendRule, "rtt_session_id", webinar1);
    await requires(ascendRule, "rtt_session_id", webinar2);
    await requires(ascendRule, "rtt_session_id", visitDay);
    await requires(ascendRule, "assignment_id", await idOf("assignments", "title", "School improvement plan"));

    // ── cohort "ASCEND 0.1 demo B": automatic completion, live ─────────────
    // Sonam Dolkar (no login) has Phase 1 completed and was present at one of two held sessions (1 of 2,
    // below 80%). Marking her at the other, with "Demo B completion" on, completes her automatically.
    const cohortB = await one(
      `INSERT INTO cohorts (programme_id, code, label, starts_on, ends_on, status) VALUES ($1, 'ASCEND-0.1-B', 'ASCEND 0.1 demo B', $2, $3, 'running') RETURNING id`,
      [ASCEND, day(-30), day(60)],
    );
    const sonamEnrolment = await enrol(ASCEND, cohortB, "ascend_participant_id", participant.sonam, day(-30));
    await db.query(
      `INSERT INTO enrolment_phases (enrolment_id, programme_id, phase_id, status, completed_on, recorded_by_user_id) VALUES ($1, $2, $3, 'completed', $4, $5)`,
      [sonamEnrolment, ASCEND, ascendPhase1, day(-3), ids.progadmin],
    );
    const demoB1 = await ascendSession(cohortB, 1, "Demo B session 1: Leading learning", at(-10, "10:00"), "webinar", { minutes: 60, link: "https://meet.google.com/demo-ascend-b1", status: "held" });
    const demoB2 = await ascendSession(cohortB, 2, "Demo B session 2: Using data for school improvement", at(-4, "10:00"), "webinar", { minutes: 60, link: "https://meet.google.com/demo-ascend-b2", status: "held" });
    await db.query(
      `INSERT INTO rtt_attendance (rtt_session_id, enrolment_id, status, marked_by_user_id, marked_at, minutes_attended) VALUES ($1, $2, 'present', $3, $4, 60)`,
      [demoB1, sonamEnrolment, ids.progadmin, at(-10, "11:15")],
    );
    const demoBRule = await closingRule(cohortB, "Demo B completion");
    await requires(demoBRule, "phase_id", ascendPhase1);
    await requires(demoBRule, "rtt_session_id", demoB1);
    await requires(demoBRule, "rtt_session_id", demoB2);

    // ── tsering's draft plan: hers alone until she sends it (AP-M) ─────────
    const draftPlan = await one(
      `INSERT INTO course_outlines (subject_id, grade, term, name, weeks, sessions_count, owner_teacher_id, status, approval_status)
       VALUES ((SELECT id FROM subjects WHERE code = 'MAT'), 4, 2, 'Fractions, Grade 4, Term 2', 4, 1, $1, 'planned', 'draft') RETURNING id`,
      [teacher.tsering],
    );
    await db.query(
      `INSERT INTO outline_lessons (outline_id, sequence, title, week, objectives, activities, materials) VALUES ($1, 1, $2, 1, $3, $4, $5)`,
      [
        draftPlan,
        "Halves and quarters with folded paper",
        "Pupils name and compare halves and quarters of a whole.",
        "Fold paper strips into halves and quarters; match each part to its fraction card; compare in pairs.",
        "Paper strips, fraction cards, chart paper.",
      ],
    );

    // ── mentoring: one meeting next week for Tsering's pairing ─────────────
    await db.query(
      `INSERT INTO mentor_meetings (pairing_id, scheduled_at, duration_minutes, mode, status)
       SELECT p.id, $2, 45, 'video', 'scheduled' FROM mentor_pairings p JOIN mentors m ON m.id = p.mentor_id WHERE m.name = 'Dr. Anjali Bhatt' AND p.teacher_id = $1`,
      [teacher.tsering, at(6, "16:00")],
    );
    // The pairing's counters, as the mentorship actions keep them (booked or held, not cancelled or missed; the last one held).
    await db.query(
      `UPDATE mentor_pairings p SET
         meetings_count = (SELECT count(*)::int FROM mentor_meetings m WHERE m.pairing_id = p.id AND m.status NOT IN ('cancelled', 'missed')),
         last_meeting_at = (SELECT max(m.scheduled_at) FROM mentor_meetings m WHERE m.pairing_id = p.id AND m.status NOT IN ('cancelled', 'missed') AND m.scheduled_at <= now())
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
