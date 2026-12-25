// An INVENTED roster of 35 + 35 nominations with the collision pattern of the real lists (spec 175): five rows are
// affected, because one phone number appears twice and two names appear in both districts. Nobody here exists.
// Counts come from the check, never from a number written down here.

export const DISTRICTS = ["leh", "kargil"] as const;
export type District = (typeof DISTRICTS)[number];
export type RosterRow = { district: District; no: number; fullName: string; phone: string; email: string; verified: boolean };

/** `tag` keeps two runs apart (letters and digits). `emails`: false is the state of the real lists, nobody has an address. */
export function roster(tag: string, opts: { emails: boolean; verified?: boolean } = { emails: true }): RosterRow[] {
  const verified = opts.verified ?? opts.emails;
  const digits = String([...tag].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 100_000, 7)).padStart(5, "0");
  const rows: RosterRow[] = DISTRICTS.flatMap((district, d) =>
    Array.from({ length: 35 }, (_, i) => ({
      district,
      no: i + 1,
      fullName: `Invented ${district === "leh" ? "Leh" : "Kargil"} ${tag} ${String(i + 1).padStart(2, "0")}`,
      phone: `9${digits}${d}${String(i + 1).padStart(3, "0")}`,
      email: opts.emails ? `${district}${i + 1}.${tag.toLowerCase()}@roster.test` : "",
      verified,
    })),
  );
  const at = (district: District, no: number) => rows.find((r) => r.district === district && r.no === no)!;
  // Two names in both districts: four rows.
  at("kargil", 3).fullName = at("leh", 7).fullName;
  at("kargil", 21).fullName = at("leh", 30).fullName;
  // One number twice: a fifth row, with one of the four.
  at("leh", 12).phone = at("leh", 7).phone;
  return rows;
}

/** The file of one district (or of both) as the page takes it. */
export const rosterCsv = (rows: readonly RosterRow[]) =>
  ["fullName,email,phone,identityVerified,institutionKind,designation", ...rows.map((r) => [r.fullName, r.email, r.phone, r.verified ? "yes" : "", "na", "Headmaster"].join(","))].join("\n");
