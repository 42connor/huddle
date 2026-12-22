// Pictures Huddle draws itself, as SVG: the friend-connect QR card (shown as an image in chat)
// and the link preview for an event page. render.ts turns them into PNGs with the bundled fonts.
import QRCode from "qrcode";
import type { Theme } from "./store.js";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Poster colours: a field and the ink that sits on it. Also used by the web pages. */
/** The event's colours: the host's own (Premium), with whichever of black or white reads better on it, or its theme. */
export function lookOf(ev: { theme: Theme; look?: { color?: string } }) {
  const c = ev.look?.color;
  if (!c) return THEME[ev.theme] ?? THEME.tomato;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return { bg: c, fg: 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "#17110f" : "#ffffff" };
}

export const THEME: Record<Theme, { bg: string; fg: string }> = {
  tomato: { bg: "#F2402A", fg: "#FFF6EE" },
  lime: { bg: "#C9F03C", fg: "#12160A" },
  cobalt: { bg: "#2F4BEA", fg: "#F3F2FF" },
  pink: { bg: "#FF92C8", fg: "#2B0A1B" },
  night: { bg: "#151515", fg: "#F6F2EA" },
  tangerine: { bg: "#FF8A1F", fg: "#1E0E00" },
  mint: { bg: "#9FE7C6", fg: "#0B231A" },
  grape: { bg: "#5C2EDB", fg: "#F7F1FF" },
};
export const BRAND = { red: "#F2402A", ink: "#160C0A", paper: "#FFFFFF" };
const DISPLAY = "Syne";
const TEXT = "Onest";

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
/** Emoji don't render in the PNGs (no colour emoji font), so drop them there. */
const plain = (s: string) => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").trim();

/** Plain square-module QR (best for phone cameras), drawn into a size x size box at (x, y). */
export function qrSvg(text: string, x: number, y: number, size: number, ink = "#111") {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const c = size / n;
  let d = "";
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (qr.modules.get(r, col)) d += `M${(x + col * c).toFixed(2)} ${(y + r * c).toFixed(2)}h${c.toFixed(2)}v${c.toFixed(2)}h-${c.toFixed(2)}z`;
  return `<path d="${d}" fill="${ink}" shape-rendering="crispEdges"/>`;
}

/** A QR on its own, for pages (tickets, your card on the web). */
export function qrOnly(text: string, size = 320) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><rect width="${size}" height="${size}" fill="#fff"/>${qrSvg(text, 16, 16, size - 32)}</svg>`;
}

/** Greedy word wrap by an average glyph width; good enough for big display type. */
function wrap(text: string, maxChars: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars && cur) (lines.push(cur), (cur = w));
    else cur = (cur + " " + w).trim();
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) (lines.length = maxLines), (lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "") + "…");
  return lines;
}

export interface ConnectCard {
  name: string;
  username: string;
  agentName: string;
  agentPlatform: string;
  homeArea?: string;
  interests: string[];
  friends: number;
  link: string;
  code: string;
}

/** 600 x 900, phone-shaped: a red block with who they are and whose agent you'll be talking to, then the QR. */
export function connectCardSvg(d: ConnectCard) {
  const W = 600, H = 900, R = BRAND.red, INK = BRAND.ink, FG = "#FFF6EE";
  // Syne ExtraBold runs about 0.95em per character: break names onto two lines and shrink to fit.
  const name = wrap(plain(d.name), 10, 2);
  const nameSize = Math.min(58, Math.floor(504 / (Math.max(...name.map((l) => l.length), 1) * 0.95)));
  const nameY = 128;
  const lineH = Math.round(nameSize * 1.07);
  const handleY = nameY + (name.length - 1) * lineH + 52;
  const agentY = handleY + 40;
  const chips: string[] = [];
  let cx = 0, row = 0;
  for (const t of d.interests.slice(0, 6).map(plain).filter(Boolean)) {
    const label = t.slice(0, 18);
    const w = label.length * 9.4 + 30;
    if (cx + w > W - 96) (row++, (cx = 0));
    if (row > 0) break;
    chips.push(`<g transform="translate(${cx} 0)"><rect width="${w}" height="34" rx="17" fill="none" stroke="${FG}" stroke-opacity="0.55" stroke-width="1.5"/><text x="${w / 2}" y="23" font-size="16" font-weight="600" text-anchor="middle" fill="${FG}" font-family="${TEXT}">${esc(label)}</text></g>`);
    cx += w + 8;
  }
  const meta = [d.homeArea && plain(d.homeArea), `${d.friends} friend${d.friends === 1 ? "" : "s"} on Huddle`].filter(Boolean).join(", ");
  const top = 470;
  const qrSize = 270;
  const qrX = (W - qrSize) / 2;
  const qrY = top + 52;
  const agentLabel = d.agentName === d.agentPlatform ? esc(d.agentName) : `${esc(d.agentName)} <tspan fill-opacity="0.7" font-weight="400">on ${esc(d.agentPlatform)}</tspan>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><clipPath id="c"><rect width="${W}" height="${H}" rx="40"/></clipPath></defs>
<g clip-path="url(#c)">
<rect width="${W}" height="${H}" fill="#fff"/>
<rect width="${W}" height="${top}" fill="${R}"/>
<text x="48" y="64" font-size="22" font-weight="800" fill="${FG}" font-family="${DISPLAY}">huddle</text>
<circle cx="${W - 76}" cy="58" r="28" fill="${FG}"/>
<text x="${W - 76}" y="67" font-size="23" font-weight="800" text-anchor="middle" fill="${R}" font-family="${DISPLAY}">${esc(initials(plain(d.name)))}</text>
${name.map((l, i) => `<text x="46" y="${nameY + 34 + i * lineH}" font-size="${nameSize}" font-weight="800" letter-spacing="-1.5" fill="${FG}" font-family="${DISPLAY}">${esc(l)}</text>`).join("\n")}
<text x="48" y="${handleY + 22}" font-size="24" font-weight="600" fill="${FG}" fill-opacity="0.85" font-family="${TEXT}">@${esc(d.username)}</text>
<text x="48" y="${agentY + 34}" font-size="20" fill="${FG}" fill-opacity="0.85" font-family="${TEXT}">Their agent is</text>
<text x="48" y="${agentY + 64}" font-size="26" font-weight="700" fill="${FG}" font-family="${DISPLAY}">${agentLabel}</text>
<g transform="translate(48 ${top - 86})">${chips.join("")}</g>
${meta ? `<text x="48" y="${top - 26}" font-size="17" fill="${FG}" fill-opacity="0.8" font-family="${TEXT}">${esc(meta)}</text>` : ""}
${qrSvg(d.link, qrX, qrY, qrSize, INK)}
<text x="${W / 2}" y="${qrY + qrSize + 50}" font-size="18" text-anchor="middle" fill="#5f5754" font-family="${TEXT}">Scan to connect, or tell your agent</text>
<text x="${W / 2}" y="${qrY + qrSize + 88}" font-size="30" font-weight="800" letter-spacing="6" text-anchor="middle" fill="${INK}" font-family="${DISPLAY}">${esc(d.code)}</text>
</g>
</svg>`;
}

export interface PosterData {
  title: string;
  theme: Theme;
  look?: { color?: string };
  when: string;
  where?: string;
  host: string;
}

/** 1200 x 630 link preview for an event page: the poster colour, the title huge, when and who. */
export function posterSvg(d: PosterData) {
  const W = 1200, H = 630;
  const t = lookOf(d);
  const title = plain(d.title) || "Untitled";
  const size = title.length > 34 ? 84 : title.length > 20 ? 104 : 128;
  const lines = wrap(title, Math.floor(1080 / (size * 0.6)), 3);
  const lh = size * 0.98;
  const y0 = 330 - ((lines.length - 1) * lh) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="${t.bg}"/>
<text x="64" y="86" font-size="30" font-weight="800" fill="${t.fg}" font-family="${DISPLAY}">huddle</text>
${lines.map((l, i) => `<text x="60" y="${y0 + i * lh}" font-size="${size}" font-weight="800" letter-spacing="-2" fill="${t.fg}" font-family="${DISPLAY}">${esc(l)}</text>`).join("\n")}
<text x="64" y="${H - 104}" font-size="34" font-weight="600" fill="${t.fg}" font-family="${TEXT}">${esc(plain(d.when))}${d.where ? `<tspan fill-opacity="0.75" font-weight="400">, ${esc(plain(d.where))}</tspan>` : ""}</text>
<text x="64" y="${H - 56}" font-size="28" fill="${t.fg}" fill-opacity="0.75" font-family="${TEXT}">Hosted by ${esc(plain(d.host))}</text>
</svg>`;
}
