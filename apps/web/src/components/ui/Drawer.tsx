// A panel over the page: a right-hand drawer on a desktop, a bottom sheet on
// a phone (globals.css .gml-drawer). It is server-rendered and opened by its
// page's URL (for example ?edit=<id>), so it needs no client state and keeps
// working without JavaScript; closing is a link back to the page without it.
// Title, close label and contents are the caller's.

import type { ReactNode } from "react";
import Link from "next/link";
import { Icon } from "@/components/nav/Icon";

export function Drawer({
  id,
  title,
  closeHref,
  closeLabel,
  children,
  footer,
}: {
  id: string;
  title: ReactNode;
  closeHref: string;
  closeLabel: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const titleId = `${id}-title`;
  return (
    <>
      <Link href={closeHref} className="gml-drawer-backdrop" aria-hidden tabIndex={-1} scroll={false} />
      <section id={id} role="dialog" aria-labelledby={titleId} className="gml-drawer">
        <div className="gml-drawer-head">
          <h2 id={titleId} className="gml-drawer-title">
            {title}
          </h2>
          <Link href={closeHref} className="gml-drawer-close" aria-label={closeLabel} scroll={false}>
            <Icon name="x" size={18} stroke={1.8} />
          </Link>
        </div>
        <div className="gml-drawer-body">{children}</div>
        {footer ? <div className="gml-drawer-foot">{footer}</div> : null}
      </section>
    </>
  );
}
