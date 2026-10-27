// Every demo role, on the desktop and on a phone: signs in through real
// Supabase Auth, lands on Home, is offered exactly her own destinations, keeps
// her session across a reload, and signs out. A wrong password is refused.
// dawa is the kept login of AP-C (a closed teacher record, a live trainer role);
// nawang, the locked one, is refused at sign-in (02).
import { expect, test } from "@playwright/test";
import { account, expectNoHorizontalOverflow, KEYS, navHrefs, signIn, signOut, type Key } from "./support";

/** Destinations each person must be offered (anywhere in her menus), and must not be. */
const NAV: Record<Key, { has: string[]; lacks: string[] }> = {
  superadmin: { has: ["/dashboard", "/approvals", "/admin", "/admin/users", "/admin/programmes"], lacks: ["/training", "/programmes"] },
  progadmin: { has: ["/dashboard", "/approvals", "/admin/programmes"], lacks: ["/training", "/programmes"] },
  tsering: { has: ["/dashboard", "/teaching", "/rtt", "/inbox"], lacks: ["/admin", "/admin/programmes", "/training", "/programmes"] },
  anjali: { has: ["/mentorship", "/observation"], lacks: ["/admin", "/training", "/programmes", "/teaching"] },
  observer: { has: ["/observation"], lacks: ["/admin", "/training", "/programmes", "/teaching", "/mentorship"] },
  stanzin: { has: ["/training", "/inbox"], lacks: ["/admin", "/rtt", "/repo", "/teaching", "/observation", "/programmes"] },
  deachen: { has: ["/training", "/inbox"], lacks: ["/admin", "/rtt", "/repo", "/teaching", "/observation", "/programmes"] },
  karma: { has: ["/training", "/inbox"], lacks: ["/admin", "/rtt", "/repo", "/teaching", "/observation", "/programmes"] },
  tashi: { has: ["/programmes", "/inbox"], lacks: ["/admin", "/rtt", "/repo", "/teaching", "/observation", "/training"] },
  rinchen: { has: ["/teaching", "/rtt", "/training"], lacks: ["/admin", "/programmes"] },
  padma: { has: ["/teaching", "/rtt", "/programmes"], lacks: ["/admin", "/training"] },
  iqbal: { has: ["/mentorship", "/training"], lacks: ["/admin", "/programmes", "/teaching"] },
  // Her teacher record is closed, but her RTT trainer role is live: the login is kept as a member's (AP-C).
  dawa: { has: ["/dashboard", "/training", "/inbox"], lacks: ["/teaching", "/rtt", "/repo", "/admin", "/programmes", "/observation"] },
};

for (const key of KEYS) {
  test(`${key}: signs in, sees her own destinations, keeps the session on reload, signs out`, async ({ page }) => {
    const me = account(key);
    await signIn(page, key);
    await expect(page).toHaveURL(/\/dashboard/);
    // The greeting names her (first name, after any title).
    const first = me.name.replace(/^(Dr\.|Prof\.)\s+/, "").split(" ")[0]!;
    await expect(page.locator("main")).toContainText(first);
    await expectNoHorizontalOverflow(page);

    const offered = new Set(await navHrefs(page));
    await page.goto("/menu");
    for (const href of await page.$$eval("main a[href]", (els) => els.map((e) => e.getAttribute("href") ?? ""))) offered.add(href);
    for (const href of NAV[key].has) expect([...offered], `${key} is offered ${href}`).toContain(href);
    for (const href of NAV[key].lacks) expect([...offered], `${key} is not offered ${href}`).not.toContain(href);

    // The session survives a reload and a new page in the same browser.
    await page.goto("/dashboard");
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard/);

    await signOut(page);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });
}

test("a wrong password is refused and nobody is signed in", async ({ page }) => {
  await page.goto("/login");
  await page.locator('input[type="email"]').fill(account("tashi").email);
  await page.locator('input[type="password"]').fill("not-her-password");
  await page.locator('button[type="submit"]').click();
  // Wait for the answer: navigating while the sign-in is in flight would abort it, and pass for any password.
  await expect(page.getByRole("alert").filter({ hasText: "Incorrect email or password." })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
});
