// The username of an ASCEND participant (spec 175): a plain word and three digits, in front of a real login, for people
// who do not want to type an e-mail address on a phone. The password check stays with the sign-in service, which knows
// only the address. It says who is signing in, is no secret and opens nothing by itself; still it goes into no log,
// audit row, address, trainer's page or download.
//
// It never changes and is never given to anybody else (_post/033, ascend_access_id_kept).

import "server-only";
import { randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import { ascendParticipants, users } from "@gml/db/schema";
import type { Db } from "@/lib/visibility";

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Easy to spell and to say on the phone. No word says anything about a person, a place in Ladakh or a party. */
// i18n-ignore: a username is the same in every language
export const WORDS = `
acorn album almond amber anchor apple apricot arrow autumn badge bamboo banana banner barley basket bell bench
blanket blossom blue boat book bottle branch bread breeze brick bridge bright brook brush bucket button cabin cactus
camera candle canoe canvas canyon carpet carrot cashew castle cedar chair chalk cherry circle clay cloud clover comet
compass copper coral corn cotton crayon cricket crystal cup curtain cushion dahlia daisy dawn delta desert diamond dolphin
door dove drum dune eagle earth echo ember emerald engine envelope evening falcon farm feather fern ferry field finch
flute folder forest fountain galaxy garden giraffe glass globe gold grain granite grape grass green guitar
hammock harvest hazel helmet heron honey horizon horse iris island ivory jacket jasmine jewel jigsaw jungle kayak
kettle ladder lagoon lake lamp lavender leaf lemon library lily linen lion magnet mango maple marble marigold
market meadow medal meteor mirror monsoon moon morning mosaic music nectar needle nest notebook oak oasis ocean
olive opal orange orbit orchard orchid otter paddle palm panda papaya paper parcel parrot peach pearl pebble pelican
pencil penguin pepper piano picnic pillow pine planet plum pocket poem pond poplar postcard pumpkin purple puzzle rabbit
radio rain rainbow ribbon rice river robin rocket rose ruby silver sparrow spoon stone sugar summer sunset tulip
violet walnut water willow window winter yellow zebra`.trim().split(/\s+/);

const anyName = () => `${WORDS[randomInt(WORDS.length)]}-${randomInt(100, 1000)}`;

/**
 * The participant's username, given now if there is none yet; null while no login is linked. Call it in the transaction
 * that links or creates the login. `pick` is for tests.
 */
export async function giveUsername(tx: Tx, participantId: string, pick = anyName): Promise<string | null> {
  const [p] = await tx
    .select({ username: ascendParticipants.accessId, userId: ascendParticipants.userId })
    .from(ascendParticipants)
    .where(eq(ascendParticipants.id, participantId))
    .for("no key update"); // i18n-ignore: a Postgres lock strength, never shown
  if (!p?.userId) return null;
  if (p.username) return p.username;
  for (let tries = 0; tries < 50; tries++) {
    const username = pick();
    try {
      // A savepoint: a name that somebody has must not end the caller's transaction.
      await tx.transaction((s) => s.update(ascendParticipants).set({ accessId: username }).where(eq(ascendParticipants.id, participantId)));
      return username;
    } catch (err) {
      const e = err as { constraint?: string; cause?: { constraint?: string } };
      if ((e.constraint ?? e.cause?.constraint) !== "ascend_participants_access_id_uq") throw err;
    }
  }
  throw new Error("no free username found");
}

const plain = (typed: string) => typed.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);

/** "River 482" is river-482: capitals, spaces and the hyphen do not matter. Null when it cannot be a username. */
export function usernameFrom(typed: string): string | null {
  const m = /^([a-z]{3,10})(\d{3})$/.exec(plain(typed));
  return m ? `${m[1]}-${m[2]}` : null;
}

/**
 * The address to sign in with for a typed username. Nobody's username gets an address that cannot exist, so the caller
 * goes the same way with it: the sign-in page never says whether a username exists.
 */
export async function addressOf(db: Db, typed: string): Promise<string> {
  const [found] = await db
    .select({ email: users.email })
    .from(ascendParticipants)
    .innerJoin(users, eq(users.id, ascendParticipants.userId))
    .where(eq(ascendParticipants.accessId, usernameFrom(typed) ?? ""));
  return found?.email ?? `${plain(typed) || "nobody"}@username.invalid`;
}
