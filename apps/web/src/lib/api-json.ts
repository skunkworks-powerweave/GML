import "server-only";
import { NextResponse } from "next/server";
import type { ZodError } from "zod";
import { readCapped } from "@/lib/request-body";

// Reading a route handler's JSON body, and answering when it is wrong.
//
// `await req.json().catch(() => ({}))` turned a body that is not JSON into an
// EMPTY body, and the handler carried on as if the caller had sent `{}`:
// PUT /api/user-prefs answered 200 {"ok":true} and audited an update, POST
// /api/helpdesk/tickets put a help request in every administrator's inbox, and
// PUT /api/admin/system-settings said "empty_patch" -- each one telling the
// caller something about a request it never read.
//
// And the 400s returned zod's issues verbatim. zod 3 copies the rejected value
// into an issue's `received` AND into its message ("... received '<value>'"),
// so a 2 MB field came back twice in the response, and an array of thousands
// of bad entries came back as thousands of issues.

/** 400 for a body that is not JSON. The parser's message is not echoed. */
export function invalidJson(): NextResponse {
  return NextResponse.json({ error: "invalid_json" }, { status: 400 });
}

/**
 * The request body parsed as JSON, or the 400 to return instead.
 *
 * An empty body is malformed too, unless the route opts in with `allowEmpty`
 * (then it reads as `{}`): only a route whose every field is optional should.
 */
/**
 * The most a JSON body may be unless a route asks for more: the 1 MB a server
 * action may send. Reading stops there, so an oversized body costs no memory
 * beyond it and is never handed to zod (production release review: these
 * routes read whatever the proxy forwarded, up to 10 MB).
 */
export const MAX_JSON_BODY_BYTES = 1024 * 1024;

export async function readJsonBody(
  req: Request,
  { allowEmpty = false, maxBytes = MAX_JSON_BODY_BYTES }: { allowEmpty?: boolean; maxBytes?: number } = {},
): Promise<{ body: unknown; response?: never } | { body?: never; response: NextResponse }> {
  let raw: string;
  try {
    const bytes = await readCapped(req, maxBytes);
    if (bytes === null) return { response: NextResponse.json({ error: "too_large" }, { status: 413 }) };
    raw = new TextDecoder().decode(bytes);
  } catch {
    return { response: invalidJson() };
  }
  if (raw.trim() === "") return allowEmpty ? { body: {} } : { response: invalidJson() };
  try {
    return { body: JSON.parse(raw) as unknown };
  } catch {
    return { response: invalidJson() };
  }
}

const MAX_ISSUES = 20;
const MAX_MESSAGE = 200;

/**
 * zod issues as a 400 body may carry them: which field, and why, bounded.
 * `received` and every other echo of the input are dropped; the message, which
 * can quote the input, is cut to MAX_MESSAGE characters.
 */
export function publicIssues(error: ZodError): Array<{ path: (string | number)[]; message: string }> {
  return error.issues
    .slice(0, MAX_ISSUES)
    .map((issue) => ({ path: issue.path, message: issue.message.slice(0, MAX_MESSAGE) }));
}
