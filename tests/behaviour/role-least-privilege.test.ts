// Least privilege for a role that is not one of today's five (spec 172, F1-01).
//
// rttScope and repoScope used to grant the programme-wide view to "everyone but
// a teacher", so the planned least-privilege role `member` -- or any role added
// later -- would have seen every RTT subject and every teacher's record, phone
// numbers included. Both now grant that view to STAFF_ROLES only; anything else
// gets nothing unless it is a teacher.

import { test } from "node:test";
import assert from "node:assert/strict";
import { STAFF_ROLES } from "../../packages/shared/src/auth/roles.ts";
import { DENY_ALL, type Actor, type Db } from "../../apps/web/src/lib/visibility.ts";
import { rttScope } from "../../apps/web/src/lib/rtt/scope.ts";
import "./_ui.js"; // installs the @/ alias the dynamic import below needs
const teachingVisibility = () => import("../../apps/web/src/lib/teaching/visibility.ts");

// No query runs for such a role, so no database is needed; an unknown role must
// be decided before any lookup.
const noDb = {} as Db;
const stranger = { id: "00000000-0000-0000-0000-00000000beef", role: "member" } as unknown as Actor;

test("staff roles are exactly the four that had the programme-wide view", () => {
  assert.deepEqual([...STAFF_ROLES].sort(), ["mentor", "observer", "programme_admin", "super_admin"]);
});

test("a non-staff, non-teacher role sees no RTT subject", async () => {
  const scope = await rttScope(noDb, stranger, { district: "anything" });
  assert.equal(scope.isStaff, false);
  assert.equal(scope.isAdmin, false);
  assert.equal(scope.place, null);
  assert.equal(scope.subjectWhere, DENY_ALL);
});

test("a non-staff, non-teacher role owns nothing in the Repository", async () => {
  const { learnersWhere, mentorsWhere, repoScope, schoolsWhere, sessionsWhere, teachersWhere } = await teachingVisibility();
  const scope = await repoScope(noDb, stranger);
  assert.deepEqual(scope, { own: true, teacher: null, links: [] });
  for (const where of [teachersWhere, sessionsWhere, schoolsWhere, mentorsWhere, (s: typeof scope) => learnersWhere(s)]) {
    assert.equal(where(scope), DENY_ALL);
  }
});
