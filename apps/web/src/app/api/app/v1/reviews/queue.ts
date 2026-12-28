// Shared by the review routes: who may open the queue, as /approvals decides it
// (requireDecider), for attempts at programme tasks only.

import "server-only";
import { db } from "@gml/db";
import { appError } from "@/lib/api-guards";
import { decidableTypes } from "@/lib/approvals";
import type { Actor } from "@/lib/visibility";

export const notReviewer = async (actor: Actor) => ((await decidableTypes(db, actor)).includes("assignment_submission") ? null : appError("forbidden", 403));
