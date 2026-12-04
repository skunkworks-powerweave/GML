// Spec 122 — POST /api/helpdesk/tickets
//
// The HelpPanel's "Talk to a person" card has three buttons:
//   1. WhatsApp programme team → wa.me deep-link with a pre-filled message
//   2. Email admin              → mailto: with the page slug in the subject
//   3. Open helpdesk ticket     → POSTs here
//
// The lighter path (no new table): insert a notifications row for every active
// programme_admin user with `kind="helpdesk.ticket"`. The inbox view (spec 070)
// already renders notifications, so the admins see the ticket alongside their
// other operational events. Retention is handled by the spec 107 SM-8 cron.
//
// IN EACH ADMINISTRATOR'S LANGUAGE. The rows are written through
// notifyLocalized (lib/notify-localized.ts): the subject, and the body when
// the caller sent no message of their own, come from the "help" namespace
// (help.ticket.*) in the language each administrator saved, with a known help
// topic named by its title in that language. A `message` is the caller's own
// text and is stored as sent. The JSON answers below are for the calling
// code, not for people, and stay as they are.
//
// Method matrix:
//   POST                          → 200 { ok:true, delivered:number }
//   POST (no session)             → 401 { error:"unauthenticated" }
//   POST (body not JSON)          → 400 { error:"invalid_json" }
//   POST (malformed body)         → 400 { error:"validation_failed", issues:[{path,message}] }
//   POST (over 5 per user / hour) → 429 { error:"rate_limited", retryAfterMs } + Retry-After;
//                                   audited once per user per hour, not per refusal
//   GET / PUT / DELETE / PATCH    → 405 { error:"method_not_allowed" }
//
// An EMPTY body is still a ticket with the defaults (every field is optional).
// A body that is not JSON is not: it used to be read as `{}` too, which put
// whatever a broken client or a script sent into every administrator's inbox.
//
// SM-1 (audit on every mutation): writes action="helpdesk.ticket_opened" with
// metadata.{topic,pageSlug,deliveredTo}. Best-effort — a failed audit insert
// never breaks the user-facing flow.
//
// SM-7 (no PII): the request body is bounded to a few short strings (topic
// slug, page slug, free-text message ≤ 500 chars). We deliberately do not
// store learner names, video tokens, or any IDs that aren't already in the
// user's session.

import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@gml/db";
import { users } from "@gml/db/schema";
import { auth } from "@/auth";
import { recordAudit } from "@/lib/audit";
import { publicIssues, readJsonBody } from "@/lib/api-json";
import { rateLimit } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/request-body";
import { helpFor } from "@/lib/help";
import { notifyLocalized } from "@/lib/notify-localized";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  topic: z.string().max(64).nullable().optional(),
  pageSlug: z.string().max(200).optional(),
  message: z.string().max(500).optional(),
});

// Spec 154 (audit-closure MEDIUM) — bucket / window for ticket throttling.
// 5 tickets per user per hour matches the WhatsApp + email backstop: a real
// stuck user opens 1-2 tickets before they reach a human; an automated
// abuser would burn through hundreds in a minute. The window slides on a
// per-user key (session.user.id) so a shared device / VPN doesn't collide.
const HELPDESK_LIMIT = 5;
const HELPDESK_WINDOW_MS = 60 * 60 * 1000;

/**
 * Whether this refusal may write its helpdesk.ticket_rate_limited row: once
 * per user per throttle window. audit_log is append-only by trigger (_post/001)
 * and never pruned, and the throttle keeps refusing for the rest of the hour,
 * so a row per refused POST let one signed-in caller grow it without bound.
 * The slot is counted atomically in rate_limits so a concurrent burst cannot
 * slip past the way a read-then-insert dedup (recordAuditDedup) does. A
 * counter we cannot reach means no row, never an unbounded write: the request
 * is refused either way.
 */
async function takeRateLimitedAuditSlot(userId: string): Promise<boolean> {
  const slot = await rateLimit({
    bucket: "helpdesk-429-audit",
    id: userId,
    limit: 1,
    windowMs: HELPDESK_WINDOW_MS,
  }).catch((err: unknown) => {
    console.warn("[helpdesk] rate-limit audit counter unavailable; not auditing this refusal", String(err));
    return null;
  });
  return slot?.ok === true;
}

export async function POST(req: Request) {
  // A browser request from another origin (a sibling subdomain is "same site",
  // so SameSite=Lax still sends the cookie) changes nothing here; the upload
  // routes already refuse it (production release audit SEC-WEB-04).
  if (!sameOrigin(req)) return NextResponse.json({ error: "cross_origin" }, { status: 403 });
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const userId = session.user.id;
  // Null only for an account with neither a name nor an email; the ticket then
  // says "a user" in each administrator's language (help.ticket.someone).
  const userName = session.user.name ?? session.user.email ?? null;

  // Spec 154 — throttle helpdesk ticket creation. The previous shape had no
  // rate limit at all, which meant a logged-in user could spam unlimited
  // notifications into every programme_admin's inbox. We fail OPEN on Redis
  // outage so a transient infra incident doesn't lock real stuck users out
  // of asking for help — the threat we're closing is the spam vector, not
  // the help-arrival path.
  try {
    const rl = await rateLimit({
      bucket: "helpdesk",
      id: userId,
      limit: HELPDESK_LIMIT,
      windowMs: HELPDESK_WINDOW_MS,
    });
    if (!rl.ok) {
      const retryAfterSec = Math.ceil(rl.retryAfterMs / 1000);
      if (await takeRateLimitedAuditSlot(userId)) {
        void recordAudit({
          action: "helpdesk.ticket_rate_limited",
          entityType: "helpdesk",
          entityId: userId,
          metadata: { retryAfterMs: rl.retryAfterMs },
        });
      }
      return NextResponse.json(
        { error: "rate_limited", retryAfterMs: rl.retryAfterMs },
        {
          status: 429,
          headers: {
            "Retry-After": String(retryAfterSec),
          },
        },
      );
    }
  } catch (err) {
    // Redis down — log for ops, fall through so the user can still file a
    // ticket. The audit trail still records the ticket below, so abuse is
    // visible after-the-fact even when the throttle is degraded.
    console.warn("[helpdesk] rate-limit redis error — failing open", String(err));
  }

  const read = await readJsonBody(req, { allowEmpty: true });
  if (read.response) return read.response;
  const parsed = BodySchema.safeParse(read.body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation_failed", issues: publicIssues(parsed.error) },
      { status: 400 },
    );
  }
  const { topic = null, pageSlug = "/", message = null } = parsed.data;

  // Resolve programme_admin + super_admin recipients. We notify both roles
  // so a stuck end-user always reaches someone on-call.
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.active, true),
        inArray(users.role, ["programme_admin", "super_admin"] as const),
      ),
    );
  // The opener is excluded — there is no value in a ticket landing in your
  // own inbox.
  const recipients = admins.filter((u) => u.id !== userId);

  // notifications.subject is varchar(200) and pageSlug is accepted up to 200
  // chars on its own, so the concatenation overflowed and the INSERT threw --
  // taking down the whole help-request submission for a long page slug, with
  // the user told only that their request failed. Truncated to fit, with the
  // slug the part that gives way: the requester's name is the load-bearing
  // half of the line.
  const ownMessage = message?.trim().length ? message : null;
  // A help topic the dictionary knows is named by its title, in the reader's
  // language; anything else is shown as sent.
  const knownTopic = topic && helpFor(topic) ? topic : null;

  let delivered = 0;
  if (recipients.length > 0) {
    delivered = await notifyLocalized(
      db,
      "help",
      recipients.map((u) => ({
        userId: u.id,
        kind: "helpdesk.ticket",
        entityType: "helpdesk",
        entityId: topic ?? pageSlug,
        text: (t) => {
          const name = userName ?? t("ticket.someone");
          const topicName = knownTopic ? t(`entries.${knownTopic}.title`) : topic;
          return {
            subject: t("ticket.subject", { name, page: pageSlug }).slice(0, 200),
            body:
              ownMessage ??
              (topicName
                ? t("ticket.bodyTopic", { name, topic: topicName, page: pageSlug })
                : t("ticket.body", { name, page: pageSlug })),
          };
        },
      })),
    );
  }

  void recordAudit({
    action: "helpdesk.ticket_opened",
    entityType: "helpdesk",
    entityId: topic ?? pageSlug,
    metadata: { topic, pageSlug, deliveredTo: delivered },
  });

  return NextResponse.json({ ok: true, delivered }, { status: 200 });
}

export async function GET() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
export async function PUT() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
export async function DELETE() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
export async function PATCH() {
  return NextResponse.json({ error: "method_not_allowed" }, { status: 405 });
}
