# Research and trade-offs

- **No tour library.** `FTUXTour` already drew an overlay; it was generalised instead.
- **Tour progress is kept in the browser** (keyed by a hash of user and role), not in the database:
  no migration. Cost: an interrupted tour does not follow a person to another device. The
  introduction's "seen" flag stays in `user_prefs.ftux_seen_at`, so it does.
- **Feedback is a JSON-lines file**, not a table: no migration, UAT only. Cost: one app host only.
- **ngrok free plan:** identity sign-in covers 3 people a month, so the gateway has its own
  per-tester access code; an e-mail allow-list can be added on top.
- **The gateway is a second lock and a proxy** because the browser talks to Supabase Storage
  directly (uploads, video segments) and the local stack must not be reachable.
- The local stack's signing secret was changed from the public CLI default to a private one.
