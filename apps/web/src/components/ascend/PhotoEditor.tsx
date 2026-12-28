"use client";

// Her optional photo (spec 175, P6): take or choose one, move it into the frame, look at it, save, replace, remove. What the
// frame shows is what is sent: a small JPEG drawn here, so little goes over a slow connection. The server draws it again.
// On Home (`owner` set) it is a card that she can put off: it comes back at most twice, a week apart, and never blocks anything.

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { removeMyPhotoAction, saveMyPhotoAction, type PhotoAnswer } from "@/app/(authenticated)/programmes/profile/photo-actions";

const W = 480;
const H = 600;
const WEEK = 7 * 24 * 60 * 60 * 1000;
const NEVER = 3;
const START = { zoom: 1, x: 0.5, y: 0.5 };
const TAP = { minHeight: 44 };

// shortcut: "Later" is remembered on this device, as the page tours are; on another device the card may show again.
const store = (owner: string) => `gml-photo:${owner}`;
const putOff = (owner: string): { n: number; at: number } => {
  try {
    return JSON.parse(window.localStorage.getItem(store(owner)) ?? "null") ?? { n: 0, at: 0 };
  } catch {
    return { n: 0, at: 0 };
  }
};
const remember = (owner: string, n: number) => {
  try {
    window.localStorage.setItem(store(owner), JSON.stringify({ n, at: Date.now() }));
  } catch {
    // A browser without storage shows the card again.
  }
};

export function PhotoEditor({ current, mayAdd, owner }: { current: string | null; mayAdd: boolean; owner?: string }) {
  const t = useTranslations("programmes.client.photo");
  const router = useRouter();
  const [closed, setClosed] = useState(false);
  // The server cannot know what this device remembers, so it sends no card; the browser adds it.
  const due = useSyncExternalStore(
    () => () => {},
    () => !owner || (putOff(owner).n < NEVER && Date.now() - putOff(owner).at > WEEK),
    () => !owner,
  );
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const [crop, setCrop] = useState(START);
  const [said, setSaid] = useState<PhotoAnswer | "saved" | "removed" | null>(null);
  const [busy, go] = useTransition();
  const canvas = useRef<HTMLCanvasElement>(null);
  const take = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLInputElement>(null);
  const grip = useRef<{ x: number; y: number } | null>(null);

  const scale = picture ? Math.max(W / picture.width, H / picture.height) * crop.zoom : 1;
  const free = picture ? { x: picture.width * scale - W, y: picture.height * scale - H } : { x: 0, y: 0 };

  useEffect(() => {
    const c = canvas.current?.getContext("2d");
    if (!c || !picture) return;
    c.fillStyle = "#fff"; // a see-through PNG
    c.fillRect(0, 0, W, H);
    c.drawImage(picture, -free.x * crop.x, -free.y * crop.y, picture.width * scale, picture.height * scale);
  }, [picture, crop, scale, free.x, free.y]);

  if (!due || closed) return null;

  const open = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    setSaid(null);
    try {
      setPicture(await createImageBitmap(file, { imageOrientation: "from-image" }));
      setCrop(START);
    } catch {
      setSaid("not_a_photo");
    }
  };
  const save = () =>
    canvas.current!.toBlob(
      (blob) => {
        if (!blob) return setSaid("not_a_photo");
        const body = new FormData();
        body.set("photo", blob, "photo.jpg");
        go(async () => {
          const answer = await saveMyPhotoAction(body).catch(() => "storage" as const);
          if (answer !== "ok") return setSaid(answer);
          setPicture(null);
          setSaid("saved");
          // The card on Home is gone now: show the photo where it lives.
          if (owner) router.push("/programmes/profile");
          else router.refresh();
        });
      },
      "image/jpeg",
      0.85,
    );
  const later = (n: number) => {
    remember(owner!, n);
    setClosed(true);
  };
  const drag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!grip.current) return;
    const px = W / e.currentTarget.clientWidth;
    const move = (at: number, by: number, room: number) => (room > 0 ? Math.min(1, Math.max(0, at - (by * px) / room)) : at);
    const by = { x: e.clientX - grip.current.x, y: e.clientY - grip.current.y };
    grip.current = { x: e.clientX, y: e.clientY };
    setCrop((c) => ({ ...c, x: move(c.x, by.x, free.x), y: move(c.y, by.y, free.y) }));
  };
  const slider = (key: "zoom" | "x" | "y", min: number, max: number) => (
    <label style={{ display: "grid", gap: 2, fontSize: 13 }}>
      {t(key)}
      <input type="range" min={min} max={max} step={0.01} value={crop[key]} onChange={(e) => setCrop({ ...crop, [key]: Number(e.target.value) })} style={{ width: "100%", minHeight: 32 }} />
    </label>
  );

  return (
    <section className="card" data-photo style={{ padding: 14, display: "grid", gap: 10, justifyItems: "start" }}>
      <h2 style={{ margin: 0, fontFamily: "var(--serif)", fontSize: 18 }}>{t(current ? "yours" : "title")}</h2>
      <p style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>{t("notice")}</p>
      {/* The person's own picture behind a sign-in: next/image would keep a copy of it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {current && !picture ? <img src={current} alt={t("alt")} width={160} style={{ height: "auto", borderRadius: "var(--r-2)" }} /> : null}
      {picture ? (
        <div style={{ display: "grid", gap: 8, width: "100%", maxWidth: 280 }}>
          <canvas
            ref={canvas}
            width={W}
            height={H}
            role="img"
            aria-label={t("preview")}
            style={{ width: "100%", borderRadius: "var(--r-2)", border: "1px solid var(--line-2)", touchAction: "none", cursor: "grab" }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              grip.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerMove={drag}
            onPointerUp={() => (grip.current = null)}
            onPointerCancel={() => (grip.current = null)}
          />
          <p style={{ margin: 0, fontSize: 13 }}>{t("move")}</p>
          {slider("zoom", 1, 3)}
          {slider("x", 0, 1)}
          {slider("y", 0, 1)}
        </div>
      ) : null}
      <p role="status" style={{ margin: 0, fontSize: 13, color: said && said !== "saved" && said !== "removed" ? "var(--rust)" : undefined }}>
        {said === "saved" || said === "removed" ? t(said) : said && said !== "ok" ? t(`error.${said}`) : null}
      </p>
      <input ref={take} type="file" accept="image/*" capture="user" hidden data-photo-input="take" onChange={(e) => void open(e.target)} />
      <input ref={choose} type="file" accept="image/jpeg,image/png,image/webp" hidden data-photo-input="choose" onChange={(e) => void open(e.target)} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {picture ? (
          <>
            <button type="button" className="btn btn-primary" style={TAP} disabled={busy} onClick={save}>
              {t(busy ? "saving" : "save")}
            </button>
            <button type="button" className="btn" style={TAP} disabled={busy} onClick={() => setPicture(null)}>
              {t("cancel")}
            </button>
          </>
        ) : (
          <>
            {mayAdd ? (
              <>
                <button type="button" className="btn" style={TAP} disabled={busy} onClick={() => take.current!.click()}>
                  {t("take")}
                </button>
                <button type="button" className="btn" style={TAP} disabled={busy} onClick={() => choose.current!.click()}>
                  {t("choose")}
                </button>
              </>
            ) : null}
            {current ? (
              <button
                type="button"
                className="btn"
                style={TAP}
                disabled={busy}
                onClick={() =>
                  go(async () => {
                    const gone = await removeMyPhotoAction().catch(() => false);
                    setSaid(gone ? "removed" : "storage");
                    router.refresh();
                  })
                }
              >
                {t("remove")}
              </button>
            ) : null}
            {owner ? (
              <>
                <button type="button" className="btn" style={TAP} onClick={() => later(putOff(owner).n + 1)}>
                  {t("later")}
                </button>
                <button type="button" className="btn" style={TAP} onClick={() => later(NEVER)}>
                  {t("never")}
                </button>
              </>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
