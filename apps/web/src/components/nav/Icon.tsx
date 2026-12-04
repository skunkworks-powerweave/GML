// Inline SVG icon set: the Goldenmile design's line icons (24×24 grid, round
// caps), plus the older names pages still ask for (mountain, cycle, pdf,
// settings, chat, plus, menu, download, chev, chevd, whatsapp).
// 14×14 default size; stroke-currentColor so they inherit the surrounding text color.
// An unknown name renders an empty box of the same size, never a broken glyph.

type IconProps = {
  name: string;
  size?: number;
  stroke?: number;
  className?: string;
};

const PATHS: Record<string, string> = {
  // Design set
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  teaching: "M2 5.5C4.5 4 8 4 12 6c4-2 7.5-2 10-.5V19c-2.5-1.5-6-1.5-10 .5-4-2-7.5-2-10-.5zM12 6v13.5",
  rtt: "M2 20 9 8l4 6 3-4 6 10z",
  eye: "M1.5 12S5.5 5 12 5s10.5 7 10.5 7-4 7-10.5 7S1.5 12 1.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM1.5 21c0-4 3.4-6.5 7.5-6.5s7.5 2.5 7.5 6.5M16 3.5a4 4 0 0 1 0 7.5M18.5 14.8c2.4.8 4 2.9 4 6.2",
  inbox: "M3 13h5l1.5 3h5L16 13h5M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z",
  approvals: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM8 12.5l2.8 2.8L16.5 9.5",
  school: "M3 21h18M5 21V10l7-5 7 5v11M9 21v-5h6v5M12 10v.01",
  userPlus: "M15 21v-1.5A4.5 4.5 0 0 0 10.5 15h-4A4.5 4.5 0 0 0 2 19.5V21M8.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM19 8v6M22 11h-6",
  layers: "M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  more: "M5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.5-4.5",
  bell: "M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0",
  help: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM9.5 9.2a2.6 2.6 0 0 1 5 1c0 1.8-2.5 2.3-2.5 3.8M12 17v.01",
  globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z",
  chevDown: "M6 9l6 6 6-6",
  chevRight: "M9 6l6 6-6 6",
  arrow: "M5 12h14M13 6l6 6-6 6",
  lock: "M6 11h12v10H6zM8.5 11V7.5a3.5 3.5 0 0 1 7 0V11",
  calPlus: "M4 6h16v15H4zM4 10h16M8 3v4M16 3v4M12 13v5M9.5 15.5h5",
  checkSq: "M4 4h16v16H4zM8 12l3 3 5-6",
  video: "M3 6h12v12H3zM15 10l6-3v10l-6-3",
  upload: "M12 16V4M7 9l5-5 5 5M4 20h16",
  chart: "M4 20h16M7 16v-5M12 16V7M17 16v-8",
  table: "M3 5h18v14H3zM3 10h18M3 15h18M9 5v14",
  sliders: "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4",
  logout: "M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3",
  x: "M6 6l12 12M18 6 6 18",
  panel: "M4 4h16v16H4zM9 4v16",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3 2",
  alert: "M12 3 2 20h20zM12 10v4M12 17v.01",
  file: "M6 3h8l5 5v13H6zM14 3v5h5",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  check: "M5 12l5 5 9-10",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  send: "M21 3 10 14M21 3l-7 18-4-7-7-4z",
  play: "M7 4l13 8-13 8z",
  book: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11",
  // Older names, kept for the pages that use them
  mountain: "M2 20l7-12 4 7 3-5 6 10z",
  cycle: "M21 12a9 9 0 11-3-6.7L21 8M21 3v5h-5",
  pdf: "M6 3h9l4 4v14H6zM9 13h2a2 2 0 010 4H9zm0 0v-3m6 3h-3v-3m3 3v3",
  settings: "M12 8a4 4 0 100 8 4 4 0 000-8zM3 12h2m14 0h2M12 3v2m0 14v2m-7-7l-2-2m16 2l2-2M5 19l2-2m12 2l-2-2",
  chat: "M3 4h18v12H8l-5 5z",
  plus: "M5 12h14M12 5v14",
  menu: "M4 6h16M4 12h16M4 18h16",
  download: "M12 4v12M6 14l6 6 6-6M4 20h16",
  chev: "M9 6l6 6-6 6",
  chevd: "M6 9l6 6 6-6",
  whatsapp: "M12 3a9 9 0 00-7.7 13.6L3 21l4.6-1.2A9 9 0 1012 3zM8 9c0-1 1-2 2-2h1l1 3-2 1c.5 1.5 2 3 3.5 3.5l1-2 3 1v1c0 1-1 2-2 2-4 0-7-3-7-7z",
};

export function Icon({ name, size = 14, stroke = 1.5, className }: IconProps) {
  const d = PATHS[name];
  if (!d) {
    return <span aria-hidden className={className} style={{ width: size, height: size, display: "inline-block" }} />;
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d={d} />
    </svg>
  );
}
