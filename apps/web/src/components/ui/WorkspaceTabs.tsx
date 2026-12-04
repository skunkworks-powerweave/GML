"use client";

// The pages of one destination as a row of tabs, under the header: My
// Teaching's classes, students, plans, sessions, marks, progress and uploads;
// People & Accounts' login accounts, teachers, mentors and pairings; and so on
// (config/nav.ts WORKSPACE_TABS). Teacher and super_admin only -- the roles
// whose menu the Goldenmile design cut down to a few destinations.
//
// A client island because it follows the URL: the shells are rendered by the
// layout, which does not re-render on client navigation. Each tab is a plain
// link to a page that already exists; the current one is aria-current="page".
// The row scrolls sideways on a phone instead of widening the page.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { activeWorkspaceTabFor, workspaceFor } from "@/config/nav";
import type { RoleName } from "@gml/shared/auth/roles";

export function WorkspaceTabs({ role }: { role: RoleName }) {
  const pathname = usePathname();
  const t = useTranslations();
  const workspace = workspaceFor(role, pathname);
  if (!workspace) return null;
  const current = activeWorkspaceTabFor(workspace.tabs, pathname);
  return (
    <nav aria-label={t(`nav.${workspace.item.labelKey}`)} className="gml-workspace-tabs" data-testid="workspace-tabs">
      {workspace.tabs.map((tab) => (
        <Link key={tab.id} href={tab.href} aria-current={tab.id === current ? "page" : undefined} className="gml-workspace-tab">
          {t(tab.labelKey)}
        </Link>
      ))}
    </nav>
  );
}
