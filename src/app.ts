// The whole of Huddle over HTTP, as a web-standard (Request) => Response function, so the same
// code runs under Node (src/node.ts) and in a Cloudflare Durable Object (src/worker.ts).
//   /mcp, /mcp/u/<key>   the MCP endpoint (stateless, one server per request)
//   everything else      the website: landing, join, sign-in, your page, profiles, event pages
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer, applyProfile } from "./server.js";
import { CALL_PLATFORMS, hashToken, secret, UserError, type CallPlatform, type Blob, type DB, type EventRec, type Invite, type Store, type User } from "./store.js";
import { ack, cleanList, connect, createUser, endSession, friendIds, liveCode, newSession, pending, rotateCode, userByCode, userById, userBySession, userByToken, validTz } from "./social.js";
import { addSongs, drawStraws, removeSong, songsText, upSong } from "./fun.js";
import { discover, fmt, isSettled, guestName, guestOf, hosted, isHost, myEvents, placeFor, planEvent, rsvp, sendInvites, sweep, updateEvent, type PublicUrl, type Settings } from "./events.js";
import { actor, addBring, addPhoto, addPost, blast, claimBring, createPoll, deletePost, guestAction, markPaid, pickOption, react, reply, vote, type GuestAction, type Who } from "./party.js";
import { connectCardSvg, posterSvg, qrOnly } from "./card.js";
import { adminPage, CLIENT_JS, doorPage, eventForm, eventPage, joinForm, landing, layout, loginPage, mePage, messagePage, profileForm, premiumPage, profilePage, ticketPage } from "./pages.js";
import { museInstallScript } from "./muse.js";
import { canReachOut, cleanArgs, configure, noSecrets } from "./guard.js";
import { callLabel, pickWhere, pitch } from "./online.js";
import { answerListening, setListening } from "./listen.js";
import { accountOn, addAccount, linkAccounts, linked, setKind, unlinkAccount } from "./accounts.js";
import { makeMeetings, type MeetingConfig } from "./meetings.js";
import { makeStripe, stripeOn, type StripeConfig } from "./stripe.js";
import { grantPremium, isIn, isPremium, needPremium } from "./premium.js";
import { configureMaps, looksLikeMapsLink, mapsTick, originOf, pinFresh, resolvePlace, type PlaceIn } from "./maps.js";
import { ICONS } from "./icons.js";
import type { Png } from "./render.js";

export interface AppOptions {
  store: Store;
  png: Png;
  /** Fixed public address (e.g. https://huddle.example). Defaults to the address the request came in on. */
  publicUrl?: string;
  /** Beta limits from the environment: FRIEND_CAP, JOIN_COOLDOWN_HOURS, CODE_USES. */
  limits?: Record<string, unknown>;
  /** Zoom and Google app credentials, for Huddle-made meetings. Without them, hosts' agents make the links. */
  meetings?: MeetingConfig;
  /** Payments: on only with a key and a webhook secret (stripe.ts). */
  stripe?: StripeConfig;
  /** Maps keys from the environment: GOOGLE_MAPS_API_KEY, APPLE_MAPS_TEAM_ID / _KEY_ID / _PRIVATE_KEY, MAPS_GEOCODER. Defaults to limits. */
  maps?: Record<string, unknown>;
}
export type Handler = (req: Request, info?: { ip?: string }) => Promise<Response>;

const FORM_MAX = 64 * 1024;
const UPLOAD_MAX = 6 * 1024 * 1024;
const DAY = 86_400;

const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; form-action 'self' https://checkout.stripe.com https://billing.stripe.com https://connect.stripe.com; frame-ancestors 'none'; base-uri 'none'; object-src 'none'";
const baseHeaders = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin" };

const html = (body: string, status = 200, extra: HeadersInit = {}) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": CSP, ...baseHeaders, ...extra } });
const text = (body: string, status = 200, type = "text/plain; charset=utf-8", extra: HeadersInit = {}) => new Response(body, { status, headers: { "content-type": type, "cache-control": "no-store", ...baseHeaders, ...extra } });
const json = (v: unknown, status = 200) => text(JSON.stringify(v), status, "application/json");
const bytes = (b: Uint8Array, type: string, cache = "no-store", status = 200) => new Response(b as unknown as BodyInit, { status, headers: { "content-type": type, "cache-control": cache, "content-security-policy": "default-src 'none'; sandbox", ...baseHeaders } });

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function cookies(req: Request) {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get("cookie") ?? "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1));
  }
  return out;
}

/** Image types we keep, by their first bytes (never trusting the upload's own label). */
function sniff(b: Uint8Array): string | undefined {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (String.fromCharCode(...b.subarray(0, 4)) === "RIFF" && String.fromCharCode(...b.subarray(8, 12)) === "WEBP") return "image/webp";
}

const ics = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsDate = (d: string) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

// A light brake per address for sign-ups, sign-ins, link RSVPs and uploads.
const hits = new Map<string, number[]>();
function limited(key: string, perMinute: number) {
  const t = Date.now();
  const list = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
  list.push(t);
  hits.set(key, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => t - x < 60_000)) hits.delete(k);
  return list.length > perMinute;
}

export function makeApp(opts: AppOptions): Handler {
  configure(opts.limits ?? {}, opts.publicUrl);
  configureMaps(opts.maps ?? opts.limits ?? {}, opts.publicUrl);
  const { store, png } = opts;
  const meet = opts.meetings?.zoom || opts.meetings?.google ? makeMeetings(opts.meetings, store) : undefined;
  /** Huddle's owners, by account id (OWNER_IDS, comma-separated). Usernames can change hands, ids can't. */
  const pay = stripeOn(opts.stripe) ? makeStripe(opts.stripe!, store) : undefined;
  const isOwner = (id: string) => String(opts.limits?.OWNER_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean).includes(id);
  // Operator setting: link accounts the operator knows are one person's ("id,id"), once, at start.
  const pair = String(opts.limits?.LINK_ACCOUNTS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (pair.length > 1)
    store.tx((db) => {
      const [a, ...rest] = pair.map((x) => db.users.find((u) => u.id === x));
      for (const b of rest) if (a && b && !linked(db, a).includes(b)) linkAccounts(db, a, b);
    });
  const pngCache = new Map<string, Uint8Array>();
  const cachedPng = async (key: string, svg: () => string, width: number) => {
    const hit = pngCache.get(key);
    if (hit) return hit;
    const out = await png(svg(), width);
    if (pngCache.size > 200) pngCache.delete(pngCache.keys().next().value!);
    pngCache.set(key, out);
    return out;
  };

  const handle: Handler = async (req, info) => {
    const u = new URL(req.url);
    const base = (opts.publicUrl ?? u.origin).replace(/\/$/, "");
    const url: PublicUrl = (p) => base + p;
    const secure = base.startsWith("https:");
    const ip = info?.ip ?? req.headers.get("cf-connecting-ip") ?? "?";
    const path = u.pathname;
    const method = req.method;
    const jar = cookies(req);
    const setCookies: string[] = [];
    const cookie = (name: string, value: string, maxAge: number) => setCookies.push(`${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);
    const flash = (msg: string, bad = false) => cookie("hf", (bad ? "!" : "") + msg, 60);
    const takeFlash = () => {
      const f = jar.hf;
      if (!f) return undefined;
      cookie("hf", "", 0);
      return f.startsWith("!") ? { text: f.slice(1), bad: true } : { text: f };
    };
    const withCookies = (r: Response) => {
      for (const c of setCookies) r.headers.append("set-cookie", c);
      return r;
    };
    const redirect = (to: string) => withCookies(new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store" } }));
    const page = (body: string, status = 200) => withCookies(html(body, status));

    /** Every web request runs the lazy clock and reads who's signed in, in one transaction. */
    const tx = <T>(fn: (db: DB, me: User | undefined) => T) =>
      store.tx((db) => {
        sweep(db, url);
        const me = userBySession(db, jar.hs);
        // An event opens as whichever of the person's accounts is on it.
        return fn(db, me && accountOn(db, me, path.match(/^\/e\/([\w-]+)/)?.[1]));
      });
    /** Another account this browser was signed in to moments ago: proof the same person holds both. */
    const joinable = (db: DB, me: User) => {
      const o = userBySession(db, jar.hp);
      return o && !linked(db, me).includes(o) ? o : undefined;
    };
    const signIn = (db: DB, userId: string) => cookie("hs", newSession(db, userId, "web"), 60 * DAY);

    async function form(): Promise<Record<string, string> & { _all: URLSearchParams }> {
      const len = Number(req.headers.get("content-length") ?? 0);
      if (len > FORM_MAX) throw new HttpError(413, "That's too much text.");
      const body = await req.text();
      if (body.length > FORM_MAX) throw new HttpError(413, "That's too much text.");
      // The same cleaning agents' writes get: no hidden characters, HTML, markdown images or unknown links.
      const p = new URLSearchParams([...new URLSearchParams(body)].map(([k, v]) => [k, cleanArgs(v, k)]));
      return Object.assign(Object.fromEntries(p), { _all: p });
    }
    async function upload(): Promise<Blob> {
      const len = Number(req.headers.get("content-length") ?? 0);
      if (!len || len > UPLOAD_MAX) throw new HttpError(413, "That photo is too big (6 MB at most).");
      if (limited(`up:${ip}`, 40)) throw new HttpError(429, "Slow down a little.");
      const fd = await req.formData();
      const f = fd.get("file");
      if (!f || typeof f === "string") throw new HttpError(400, "No photo in that upload.");
      const b = new Uint8Array(await f.arrayBuffer());
      if (b.length > UPLOAD_MAX) throw new HttpError(413, "That photo is too big (6 MB at most).");
      const type = sniff(b) ?? (() => { throw new HttpError(415, "That isn't a photo Huddle can show (JPEG, PNG, GIF or WebP)."); })();
      return { type, bytes: b };
    }
    /** The host form's place, with a pasted Google/Apple Maps link read and the place found on the map. */
    const webPlace = async (f: Record<string, string>) => {
      if (!f.placeName?.trim() && !f.address?.trim() && !f.placeUrl?.trim()) return undefined;
      const o = store.tx((db) => {
        const me = userBySession(db, jar.hs);
        return me && { near: originOf(me), area: me.homeArea };
      });
      const p = await resolvePlace<PlaceIn>({ name: f.placeName ?? "", address: f.address || undefined, url: f.placeUrl || undefined }, { area: o?.area, near: o?.near });
      if (f.placeUrl?.trim() && !p?.name?.trim()) throw new UserError("Couldn't read a place from that maps link. Add the place's name too.");
      return p && { ...p, name: p.name ?? "" };
    };
    const uploaded = () => (req.headers.get("x-huddle-js") ? withCookies(json({ ok: true })) : undefined);

    try {
      // ---------- non-HTML ----------
      if (path === "/health") return text("ok");
      if (path === "/app.js") return text(CLIENT_JS, 200, "text/javascript; charset=utf-8", { "cache-control": "public, max-age=300" });
      if (path === "/robots.txt") return text("User-agent: *\nDisallow: /e/\nDisallow: /c/\nDisallow: /@\nDisallow: /i/\n", 200, "text/plain", { "cache-control": "public, max-age=3600" });

      // Maps housekeeping for pages (the MCP tools run it themselves): throttled, never fails.
      if (!path.startsWith("/mcp") && !path.startsWith("/b/")) await mapsTick(store);

      let m: RegExpMatchArray | null;
      if (path === "/mcp" || (m = path.match(/^\/mcp\/u\/([\w-]{20,64})$/))) {
        const key = path === "/mcp" ? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") : m![1];
        const me = key ? store.tx((db) => userByToken(db, key)?.id) : undefined;
        if (!me) return json({ error: "Unknown or missing Huddle key." }, 401);
        await noteClient(store, me, req);
        if (method !== "POST") return json({ error: "POST only (stateless server)." }, 405);
        const server = buildServer({ store, userId: me, url, png, settle: async () => { await meet?.reconcile(url); await pay?.reconcile(url); }, sells: pay && { price: pay.priceLabel, feePercent: pay.feePercent }, makesFor: meet?.makesFor });
        const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        await server.connect(transport);
        try {
          return await transport.handleRequest(req);
        } finally {
          void server.close();
        }
      }

      if (path === "/stripe/webhook") {
        if (!pay || method !== "POST") return text("Not found", 404);
        const raw = await req.text();
        if (raw.length > 512_000) return text("Too big", 413);
        return (await pay.webhook(raw, req.headers.get("stripe-signature") ?? "", url)) ? text("ok") : text("Bad signature", 400);
      }

      if (method === "POST") {
        // Forms only come from our own pages.
        const origin = req.headers.get("origin");
        if (origin && origin !== u.origin && origin !== new URL(base).origin) return text("Cross-site request refused.", 403);
        if (!origin && req.headers.get("sec-fetch-site") === "cross-site") return text("Cross-site request refused.", 403);
      }

      if ((m = path.match(/^\/b\/(b_[\w-]{16,40})$/))) {
        const b = store.getBlob(m[1]);
        return b ? bytes(b.bytes, b.type, "private, max-age=31536000, immutable") : text("Not found", 404);
      }
      const icon = path.match(/^\/icon\/([a-z]+\.(png|svg))$/);
      if (icon && ICONS[icon[1]]) return bytes(Uint8Array.from(atob(ICONS[icon[1]]), (c) => c.charCodeAt(0)), icon[2] === "svg" ? "image/svg+xml" : "image/png", "public, max-age=604800");
      if (path === "/card-sample.png") {
        const img = await cachedPng("sample", () => connectCardSvg({ name: "Sam Rivera", username: "sam", agentName: "Juniper", agentPlatform: "Muse", homeArea: "Mission, SF", interests: ["climbing", "tacos", "techno", "board games"], friends: 24, link: url("/join"), code: "HUDDLE" }), 600);
        return bytes(img, "image/png", "public, max-age=3600");
      }
      if ((m = path.match(/^\/c\/([A-Za-z0-9]{4,12})\.png$/))) {
        const card = store.tx((db) => {
          const p = userByCode(db, m![1]);
          return p && { name: p.name, username: p.username, agentName: p.agent.name, agentPlatform: p.agent.platform, homeArea: p.homeArea, interests: p.interests, friends: friendIds(db, p.id).length, link: url(`/c/${p.connectCode}`), code: p.connectCode };
        });
        if (!card) return text("Not found", 404);
        const img = await cachedPng(`c:${JSON.stringify(card)}`, () => connectCardSvg(card), 600);
        return bytes(img, "image/png", "private, max-age=300");
      }
      if ((m = path.match(/^\/muse\/([\w-]{20,64})\.sh$/))) {
        if (!store.tx((db) => userByToken(db, m![1]))) return text("Not found", 404);
        return text(museInstallScript(url(`/mcp/u/${m[1]}`)));
      }
      if ((m = path.match(/^\/e\/([\w-]+)\/songs\.txt$/))) {
        // One "Title – Artist" a line, for any playlist importer. Hosts and people on the list.
        const out = tx((db, me) => {
          const ev = db.events.find((e) => e.id === m![1]);
          if (!ev) return undefined;
          const w = whoFor(db, ev, me, jar);
          const g = w.guest ?? (w.user ? guestOf(ev, w.user.id) : undefined);
          return isHost(ev, w.user?.id) || (g && ["yes", "maybe"].includes(g.status)) ? songsText(ev) : undefined;
        });
        return out ? text(out, 200, "text/plain; charset=utf-8", { "content-disposition": `inline; filename="${m[1]}-playlist.txt"` }) : text("Not found", 404);
      }
      if ((m = path.match(/^\/e\/([\w-]+)\.ics$/))) {
        const out = tx((db, me) => {
          const ev = db.events.find((e) => e.id === m![1]);
          // Nothing goes on a calendar until the plan is settled (time, where, invites out).
          if (!ev || !isSettled(ev)) return undefined;
          const w = whoFor(db, ev, me, jar);
          const going = isHost(ev, w.user?.id) || w.guest?.status === "yes";
          const place = placeFor(ev, going);
          const join = (isHost(ev, w.user?.id) || isIn(ev, w.guest)) && ev.call?.url;
          return [
            "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Huddle//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
            `UID:${ev.id}@huddle`, `DTSTAMP:${icsDate(new Date().toISOString())}`, `DTSTART:${icsDate(ev.startsAt)}`,
            `DTEND:${icsDate(ev.endsAt ?? new Date(+new Date(ev.startsAt) + 2 * 3_600_000).toISOString())}`,
            `SUMMARY:${ics(ev.title)}`,
            place && !ev.placeTbd ? `LOCATION:${ics([place.name, place.address].filter(Boolean).join(", "))}` : join ? `LOCATION:${ics(join)}` : "",
            // Where it is on the map: calendars show the map, and Apple Calendar works out travel time and "time to leave".
            ...(place && !ev.placeTbd && !place.hidden && pinFresh(ev.place?.pin)
              ? [`GEO:${ev.place!.pin!.lat};${ev.place!.pin!.lng}`, `X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-ADDRESS="${(place.address ?? place.name).replace(/["\r\n]/g, " ")}";X-APPLE-RADIUS=70;X-TITLE="${place.name.replace(/["\r\n]/g, " ")}":geo:${ev.place!.pin!.lat},${ev.place!.pin!.lng}`]
              : []),
            `DESCRIPTION:${ics([join ? `Join on ${callLabel(ev.call!)}: ${join}${ev.call!.how ? ` (${ev.call!.how})` : ""}` : "", url(`/e/${ev.id}`)].filter(Boolean).join("\n"))}`, `URL:${url(`/e/${ev.id}`)}`, ev.status === "cancelled" ? "STATUS:CANCELLED" : "",
            "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${ics(ev.title)}`, `TRIGGER:-PT${ev.call ? 15 : 60}M`, "END:VALARM",
            "END:VEVENT", "END:VCALENDAR",
          ].filter(Boolean).join("\r\n") + "\r\n";
        });
        return out ? text(out, 200, "text/calendar; charset=utf-8", { "content-disposition": `attachment; filename="huddle-${m[1]}.ics"` }) : text("Not found", 404);
      }
      if ((m = path.match(/^\/e\/([\w-]+)\/og\.png$/))) {
        const d = store.tx((db) => {
          const ev = db.events.find((e) => e.id === m![1]);
          return ev && { key: `og:${ev.id}:${ev.updatedAt}`, title: ev.title, theme: ev.theme, look: ev.look, when: ev.dateTbd ? "Date to be decided" : fmt(ev.startsAt, ev.tz), where: ev.placeShown === "going" ? ev.area : (ev.place?.name ?? ev.area), host: userById(db, ev.hostId).name };
        });
        if (!d) return text("Not found", 404);
        return bytes(await cachedPng(d.key, () => posterSvg(d), 1200), "image/png", "public, max-age=300");
      }

      // ---------- pages ----------
      if (path === "/" && method === "GET") return page(tx((_, me) => landing(me, url(""))));

      if (path === "/join" || (m = path.match(/^\/c\/([A-Za-z0-9]{4,12})$/))) {
        const code = path === "/join" ? undefined : m![1];
        if (method === "GET") {
          const out = tx((db, me) => {
            const inviter = code ? userByCode(db, code) : undefined;
            if (code && !inviter) return messagePage("That code ran out", "Codes last a week. Ask them to show their QR again.", me);
            if (me && inviter) {
              if (inviter.id === me.id) return layout({ title: "Your card", me, body: `<main class="center" style="text-align:center"><img src="/c/${code}.png" alt="Your Huddle card" width="600" height="900" style="max-width:340px;border-radius:28px;margin:0 auto"><p class="muted" style="margin-top:16px">This is your card. Friends scan it to connect.</p></main>` });
              const already = friendIds(db, me.id).includes(inviter.id);
              return layout({ title: `Connect with ${inviter.name}`, me, body: `<main class="center" style="text-align:center"><img src="/c/${code}.png" alt="${inviter.name}'s Huddle card" width="600" height="900" style="max-width:340px;border-radius:28px;margin:0 auto">${already ? `<p style="margin-top:20px">You're already friends. <a href="/@${inviter.username}">See their profile</a></p>` : `<form method="post" style="margin-top:20px"><button class="btn full">Connect with ${inviter.name.split(" ")[0]}</button></form>`}</main>` });
            }
            if (me) return undefined;
            return layout({ title: inviter ? `Join ${inviter.name} on Huddle` : "Join Huddle", body: joinForm({ inviter, code }) });
          });
          return out ? page(out) : redirect("/me");
        }
        const f = await form();
        const signedIn = tx((db, me) => {
          if (!me || !code) return undefined;
          const r = connect(db, me, code, "qr");
          return r.friend.username;
        });
        if (signedIn) return flash("You're friends now."), redirect(`/@${signedIn}`);
        if (limited(`join:${ip}`, 6)) return page(layout({ title: "Join Huddle", body: joinForm({ code, error: "Too many sign-ups from here. Try again in a minute.", values: f }) }), 429);
        try {
          const out = tx((db) => {
            const inviter = code ? (userByCode(db, code) ?? (() => { throw new UserError("That code ran out. Ask them to show their QR again."); })()) : undefined;
            const { user, token } = createUser(db, { name: f.name ?? "", username: f.username || undefined, agentName: f.agentName || undefined, agentPlatform: f.agentPlatform === "Other" ? "Agent" : f.agentPlatform || "Muse", interests: (f.interests ?? "").split(",") });
            const tz = validTz(f.tz);
            if (tz) user.tz = tz;
            if (inviter) connect(db, user, inviter.connectCode, "qr");
            if (f.listen === "yes" || f.listen === "no") answerListening(db, user, f.listen === "yes");
            liveCode(db, user);
            signIn(db, user.id);
            return mePage({ db, me: user, url, feed: [], events: [], open: [], newKey: { mcpUrl: url(`/mcp/u/${token}`), scriptUrl: url(`/muse/${token}.sh`) } });
          });
          return page(out);
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          const inviter = code ? store.tx((db) => userByCode(db, code)) : undefined;
          return page(layout({ title: "Join Huddle", body: joinForm({ inviter, code, error: e.message, values: f }) }), 400);
        }
      }

      if (path === "/login") {
        if (method === "GET") return page(layout({ title: "Sign in", body: loginPage() }));
        if (limited(`login:${ip}`, 10)) return page(layout({ title: "Sign in", body: loginPage("Too many tries. Wait a minute.") }), 429);
        const f = await form();
        const key = (f.key ?? "").trim().replace(/.*\/mcp\/u\//, "").replace(/[^\w-]/g, "");
        const ok = key.length >= 20 && tx((db) => {
          const me = userByToken(db, key);
          if (me) signIn(db, me.id);
          return !!me;
        });
        return ok ? redirect("/me") : page(layout({ title: "Sign in", body: loginPage("That link didn't work. Ask your agent for a fresh sign-in link.") }), 400);
      }
      if ((m = path.match(/^\/login\/([\w-]{20,64})$/))) {
        const ok = tx((db) => {
          const me = userBySession(db, m![1], "login");
          if (!me) return false;
          endSession(db, m![1]);
          // Already signed in as someone else here: they can link the two from their page.
          const before = userBySession(db, jar.hs);
          if (before && !linked(db, me).includes(before)) cookie("hp", jar.hs, 600);
          signIn(db, me.id);
          return true;
        });
        const next = u.searchParams.get("next") ?? "/me";
        return ok ? redirect(/^\/(?!\/)[\w@/#.-]*$/.test(next) ? next : "/me") : page(messagePage("That link ran out", "Sign-in links work once, for 15 minutes. Ask your agent for a new one."), 400);
      }
      if (path === "/logout" && method === "POST") {
        if (jar.hs) store.tx((db) => endSession(db, jar.hs));
        cookie("hs", "", 0);
        cookie("hp", "", 0);
        return redirect("/");
      }

      if ((m = path.match(/^\/@([a-z0-9_.]{3,20})$/))) {
        const out = tx((db, me) => {
          const p = db.users.find((x) => x.username === m![1]);
          return p ? profilePage(db, p, me) : undefined;
        });
        return out ? page(out) : page(messagePage("No one here", "There's no one on Huddle with that username."), 404);
      }

      // ---------- signed in ----------
      if (path === "/me" || path.startsWith("/me/") || path === "/new") {
        const signedIn = tx((_, me) => !!me);
        if (!signedIn) return method === "GET" ? redirect(`/login`) : text("Sign in first.", 401);
        const fl = takeFlash();
        const withFlash = (s: string) => (fl ? s.replace(/(<header[\s\S]*?<\/header>)/, `$1<div class="wrap"><div class="flash${fl.bad ? " bad" : ""}">${fl.text.replace(/[<>&]/g, "")}</div></div>`) : s);

        if (path === "/me" && method === "GET")
          return page(withFlash(tx((db, me) => mePage({ db, me: me!, url, owner: linked(db, me!).some((x) => isOwner(x.id)), joinable: joinable(db, me!), feed: pending(db, me!).slice(0, 12).map((x) => ({ say: x.say, title: x.title, eventId: x.eventId })), events: myEvents(db, me!), open: discover(db, me!).slice(0, 6), calls: meet?.connections(db, me!.id), selling: !!pay }))));
        // Where ticket money goes: the host's own Stripe account, set up on Stripe's pages.
        if ((m = path.match(/^\/me\/payouts(?:\/(again|back))?$/))) {
          if (!pay) return page(messagePage("Not set up", "Payments aren't set up on this Huddle yet."), 404);
          const uid = tx((_, me) => me!.id);
          try {
            if (m[1] === "back" && method === "GET") return flash((await pay.payoutsBack(uid)) ? "You're set to sell tickets." : "Stripe still needs a few details before you can sell tickets."), redirect("/me#payouts");
            if (m[1] === "again" ? method === "GET" : !m[1] && method === "POST") return redirect(await pay.startPayouts(uid, method === "POST" ? (await form()).country : undefined, url));
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return flash(e.message, true), redirect("/me#payouts");
          }
          return text("Not found", 404);
        }
        // Connect Zoom or Google so Huddle can make meeting links (see meetings.ts).
        if ((m = path.match(/^\/me\/(connect|disconnect)\/([a-z]+)(\/callback)?$/))) {
          const [, verb, prov, back] = m;
          if (!meet?.isEnabled(prov)) return page(messagePage("Not set up", "Connecting that isn't set up on this Huddle."), 404);
          const uid = tx((_, me) => me!.id);
          if (verb === "connect" && method === "GET" && !back) {
            const s = meet.start(prov, uid, base);
            cookie("ho", s.cookie, 600);
            return redirect(s.location);
          }
          if (verb === "connect" && method === "GET" && back) {
            const r = await meet.finish(prov, uid, base, u.searchParams, jar.ho);
            cookie("ho", "", 0);
            return flash(r.text, !r.ok), redirect("/me#calls");
          }
          if (verb === "disconnect" && method === "POST" && !back) {
            await meet.disconnect(prov, uid);
            return flash(`${prov === "zoom" ? "Zoom" : "Google"} disconnected. Links Huddle already made still work.`), redirect("/me#calls");
          }
          return text("Not found", 404);
        }
        if (path === "/me/ack" && method === "POST") return tx((db, me) => ack(db, me!, pending(db, me!).map((x) => x.id))), redirect("/me");
        if (path === "/me/listening/on" && method === "POST") return tx((db, me) => answerListening(db, me!, true)), flash('Saved. Now tell your agent: "turn on Huddle notifications".'), redirect("/me");
        if (path === "/me/listening/off" && method === "POST") return tx((db, me) => setListening(db, me!, false)), flash("Notifications are off."), redirect("/me");
        if ((m = path.match(/^\/me\/accounts\/(switch|link|add|kind|unlink)$/)) && method === "POST") {
          const f = await form();
          const what = m[1];
          if (what === "add" && limited(`join:${ip}`, 6)) throw new HttpError(429, "Slow down a little.");
          try {
            const said = tx((db, me) => {
              const go = (u: User) => {
                endSession(db, jar.hs);
                signIn(db, u.id);
              };
              if (what === "switch") {
                const u = linked(db, me!).find((x) => x.id === f.to) ?? (() => { throw new UserError("That isn't one of your accounts."); })();
                go(u);
                return `You're @${u.username} now.`;
              }
              if (what === "link") {
                const o = joinable(db, me!) ?? (() => { throw new UserError("Sign in to the other account in this browser first, then open this one's sign-in link."); })();
                linkAccounts(db, me!, o);
                endSession(db, jar.hp);
                cookie("hp", "", 0);
                return `@${o.username} and @${me!.username} are linked.`;
              }
              if (what === "add") {
                const u = addAccount(db, me!, { kind: f.kind === "work" ? "work" : "personal", name: f.name, username: f.username });
                go(u);
                return `@${u.username} is ready. You're using it now.`;
              }
              if (what === "kind") return setKind(db, me!, f.kind === "work" ? "work" : "personal"), "Saved.";
              unlinkAccount(db, me!);
              return `@${me!.username} is on its own now. Make it an agent link below if it needs one.`;
            });
            flash(said);
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            flash(e.message, true);
          }
          return redirect("/me#accounts");
        }
        if (path === "/me/code" && method === "POST") return tx((db, me) => rotateCode(db, me!)), flash("New code made. The old QR no longer works."), redirect("/me");
        if (path === "/me/tz" && method === "POST") {
          const f = await form();
          tx((_, me) => {
            const tz = validTz(f.tz);
            if (tz && !me!.tz) me!.tz = tz;
          });
          return withCookies(json({ ok: true }));
        }
        if (path === "/me/key" && method === "POST") {
          const out = tx((db, me) => {
            const token = secret();
            me!.tokenHash = hashToken(token);
            return mePage({ db, me: me!, url, feed: [], events: myEvents(db, me!), open: [], newKey: { mcpUrl: url(`/mcp/u/${token}`), scriptUrl: url(`/muse/${token}.sh`) } });
          });
          return page(out);
        }
        if (path === "/me/profile") {
          if (method === "GET") return page(withFlash(tx((_, me) => profileForm(me!))));
          const f = await form();
          try {
            tx((db, me) => {
              saveProfileForm(db, me!, f);
            });
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return page(tx((_, me) => profileForm(me!, e.message)), 400);
          }
          return flash("Saved."), redirect("/me/profile");
        }
        if (path === "/me/photo" && method === "POST") {
          const b = await upload();
          const bid = `b_${secret(16)}`;
          store.putBlob(bid, b);
          const old = tx((_, me) => {
            const o = me!.photoId;
            me!.photoId = bid;
            return o;
          });
          if (old) store.delBlob(old);
          return uploaded() ?? redirect("/me/profile");
        }
        if (path === "/new") {
          if (method === "GET") {
            const copy = u.searchParams.get("copy");
            return page(tx((db, me) => {
              const src = copy ? db.events.find((e) => e.id === copy && isHost(e, me!.id)) : undefined;
              return eventForm(me!, src && { ...src, startsAt: undefined as unknown as string, endsAt: undefined }, { action: copy && src ? `/new?copy=${src.id}` : "/new", copy: !!src, ...sells(db, me!) });
            }));
          }
          const f = await form();
          try {
            const place = await webPlace(f);
            const evId = tx((db, me) => {
              const s = settingsFrom(f, true);
              if (place) s.place = place;
              const copy = u.searchParams.get("copy") ?? undefined;
              const { ev } = planEvent(db, me!, { idea: f.title ?? "", ...s, startsAt: f.startsAtIso || undefined, endsAt: f.endsAtIso || undefined, copyFrom: copy, guests: s.capacity ?? 8, capacity: s.capacity ?? 500 });
              if (f.tz && validTz(f.tz)) ev.tz = f.tz;
              ev.shortlist = [];
              ev.status = "inviting";
              const items = (f.bring ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
              if (items.length) addBring(ev, { user: me! }, items);
              return ev.id;
            });
            return flash("Your page is up. Share the link, or invite friends below."), redirect(`/e/${evId}`);
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return page(tx((db, me) => eventForm(me!, formEvent(f), { action: req.url.replace(u.origin, ""), error: e.message, ...sells(db, me!) })), 400);
          }
        }
      }

      // ---------- events ----------
      if ((m = path.match(/^\/i\/([\w-]{10,40})$/))) {
        const ev = store.tx((db) => db.events.find((e) => e.invites.some((i) => i.token === m![1])));
        if (!ev) return page(messagePage("Invite not found", "That invite link doesn't work any more."), 404);
        cookie(`hg_${ev.id}`, m[1], 180 * DAY);
        return redirect(`/e/${ev.id}`);
      }

      if ((m = path.match(/^\/e\/([\w-]+)(?:\/([a-z]+))?(?:\/([\w-]+))?$/))) {
        const [, evId, action, arg] = m;
        const exists = store.tx((db) => db.events.some((e) => e.id === evId));
        if (!exists) return page(messagePage("Event not found", "This event doesn't exist, or the link is wrong."), 404);
        const back = (msg?: string, hash = "") => (msg && flash(msg), redirect(`/e/${evId}${hash}`));

        if (!action && method === "GET") {
          const fl = takeFlash();
          return page(tx((db, me) => {
            const ev = db.events.find((e) => e.id === evId)!;
            const out = eventPage({ db, ev, who: whoFor(db, ev, me, jar), me, url });
            return fl ? out.replace(/(<\/nav>)/, `$1<div class="flash${fl.bad ? " bad" : ""}">${fl.text.replace(/[<>&]/g, "")}</div>`) : out;
          }));
        }

        if (action === "ticket" && method === "GET") {
          const out = tx((db, me) => {
            const ev = db.events.find((e) => e.id === evId)!;
            const w = whoFor(db, ev, me, jar);
            const g = w.guest;
            if (!g || g.status !== "yes") return undefined;
            return ticketPage(db, ev, g, qrOnly(url(`/e/${ev.id}/door/${g.token}`), 300), me);
          });
          return out ? page(out) : back("RSVP yes to get a ticket.");
        }
        // Back from Stripe: read how it went there, so they aren't left waiting.
        if (action === "paid" && method === "GET") {
          const gid = tx((db, me) => whoFor(db, db.events.find((e) => e.id === evId)!, me, jar).guest?.id);
          const paid = pay && gid ? await pay.ticketReturned(evId, gid, url).catch(() => false) : false;
          return back(paid ? "Paid. You're going!" : "Stripe is still confirming your payment. This page updates once it's through.");
        }
        if (action === "door" && method === "GET") {
          const out = tx((db, me) => {
            const ev = db.events.find((e) => e.id === evId)!;
            if (!me || !isHost(ev, me.id)) return arg ? messagePage("Show this to the host", "This is a guest's ticket. The host scans it to check them in.", me) : undefined;
            let msg: string | undefined;
            if (arg) {
              const g = ev.invites.find((i) => i.token === arg);
              if (!g) msg = "That ticket isn't for this event.";
              else if (g.status !== "yes") msg = `${guestName(db, g)} isn't on the going list.`;
              else {
                const already = !!g.checkedInAt;
                const r = guestAction(db, ev, me, g.id, "checkin", url);
                msg = already ? `${r.name} was already checked in.` : `${r.name} is checked in.`;
              }
            }
            return doorPage(db, ev, me, msg);
          });
          return out ? page(out) : redirect(`/login`);
        }
        if (action === "edit") {
          if (method === "GET") {
            const out = tx((db, me) => {
              const ev = db.events.find((e) => e.id === evId)!;
              return me && isHost(ev, me.id) ? eventForm(me, ev, { action: `/e/${evId}/edit`, ...sells(db, userById(db, ev.hostId)) }) : undefined;
            });
            return out ? page(out) : back("Only a host can edit this.");
          }
          const f = await form();
          try {
            const place = await webPlace(f);
            tx((db, me) => {
              if (!me) throw new UserError("Sign in first.");
              const s = settingsFrom(f, false);
              const was = db.events.find((x) => x.id === evId)?.place;
              // Same place as before: keep where it is on the map.
              if (place) s.place = was && was.name === place.name && was.address === place.address && was.url === place.url ? { ...place, pin: place.pin ?? was.pin } : place;
              updateEvent(db, me, evId, { ...s, startsAt: f.startsAtIso || undefined, endsAt: f.endsAtIso || undefined, capacity: s.capacity ?? null }, url);
            });
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return page(tx((db, me) => eventForm(me!, { ...db.events.find((x) => x.id === evId)!, ...formEvent(f) }, { action: `/e/${evId}/edit`, error: e.message, ...sells(db, userById(db, db.events.find((x) => x.id === evId)!.hostId)) })), 400);
          }
          return back("Saved. Guests hear about time or place changes.");
        }

        if (method !== "POST") return text("Not found", 404);
        if (action === "photos" || action === "poster") {
          const isPoster = action === "poster";
          if (isPoster && req.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
            await form();
            const old = tx((db, me) => {
              const ev = hosted(db, me ?? fail401(), evId);
              const o = ev.posterId;
              ev.posterId = undefined;
              ev.updatedAt = new Date().toISOString();
              return o;
            });
            if (old) store.delBlob(old);
            return redirect(`/e/${evId}/edit`);
          }
          // Check permission before storing anything.
          tx((db, me) => {
            const ev = db.events.find((e) => e.id === evId)!;
            if (isPoster) hosted(db, me ?? fail401(), evId), needPremium(db, ev.hostId, "Your own image on the invitation");
            else {
              const w = whoFor(db, ev, me, jar);
              if (!isHost(ev, w.user?.id) && (!w.guest || w.guest.status === "declined")) throw new UserError("RSVP first to add photos.");
            }
          });
          const b = await upload();
          const bid = `b_${secret(16)}`;
          store.putBlob(bid, b);
          const old = tx((db, me) => {
            const ev = db.events.find((e) => e.id === evId)!;
            if (isPoster) {
              const o = ev.posterId;
              ev.posterId = bid;
              ev.updatedAt = new Date().toISOString();
              return o;
            }
            addPhoto(db, ev, whoFor(db, ev, me, jar), bid);
          });
          if (old) store.delBlob(old);
          return uploaded() ?? redirect(isPoster ? `/e/${evId}/edit` : `/e/${evId}#photos`);
        }

        const toPay = async (guestId: string) => {
          if (!pay) return back("The host's payments are off right now. Try again later.");
          try {
            return redirect((await pay.pay(evId, guestId, url)) ?? `/e/${evId}`);
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return flash(e.message, true), redirect(`/e/${evId}`);
          }
        };
        const f = await form();
        try {
          if (action === "pay") {
            const gid = tx((db, me) => whoFor(db, db.events.find((e) => e.id === evId)!, me, jar).guest?.id);
            return gid ? await toPay(gid) : back("RSVP first.");
          }
          if (action === "rsvp") {
            const isNew = tx((db, me) => {
              const ev = db.events.find((e) => e.id === evId)!;
              const w = whoFor(db, ev, me, jar);
              return !w.user && !w.guest;
            });
            if (isNew && limited(`rsvp:${ip}`, 8)) return back("Too many RSVPs from here. Try again in a minute.");
            const answer = f.answer === "yes" || f.answer === "maybe" || f.answer === "no" ? f.answer : "yes";
            const answers = Object.fromEntries(Object.entries(f).filter(([k]) => k.startsWith("q_")).map(([k, v]) => [k.slice(2), v as string]));
            const out = tx((db, me) => {
              const ev = db.events.find((e) => e.id === evId)!;
              const w = whoFor(db, ev, me, jar);
              const r = rsvp(db, ev, w.user ? { user: w.user, guest: w.guest } : w.guest ? { guest: w.guest } : { name: f.name, contact: f.contact }, { answer, by: "human", plusOnes: f.plusOnes ? Number(f.plusOnes) : undefined, answers }, url);
              return { token: r.inv.token, id: r.inv.id, status: r.inv.status, linkGuest: !w.user };
            });
            if (out.linkGuest) cookie(`hg_${evId}`, out.token, 180 * DAY);
            if (out.status === "unpaid") return await toPay(out.id);
            const said: Record<string, string> = { yes: "You're going!", maybe: "Marked as maybe.", no: "Got it. The host knows you can't make it.", waitlist: "It's full, so you're on the waitlist. You'll move up if a spot opens.", requested: "Sent. The host will approve you soon." };
            return back(said[out.status] ?? "Saved.");
          }
          const linkPlace = action === "pitch" && looksLikeMapsLink(f.pitch) ? await resolvePlace({ name: "", url: f.pitch }) : undefined;
          if (linkPlace && !linkPlace.name) return back("Couldn't read a place from that link. Pitch it by name.", "#polls");
          const out = tx((db, me): string | undefined => {
            const ev = db.events.find((e) => e.id === evId)!;
            const w = whoFor(db, ev, me, jar);
            switch (action) {
              case "post":
                addPost(db, ev, w, f.text ?? "", url);
                return "#activity";
              case "reply":
                reply(db, ev, w, f.post ?? "", f.text ?? "", url);
                return "#activity";
              case "react":
                react(ev, w, f.post ?? "", f.e ?? "");
                return "#activity";
              case "delpost":
                deletePost(ev, w, f.post ?? "");
                return "#activity";
              case "vote":
                vote(ev, w, f.poll ?? "", f._all.getAll("o"));
                return "#polls";
              case "pick":
                if (ev.polls.find((p) => p.id === f.poll)?.kind === "where") pickWhere(db, ev, w.user ?? fail401(), { pollId: f.poll, pick: f.pick }, url);
                else pickOption(db, ev, w.user ?? fail401(), f.poll ?? "", f.pick ?? "");
                return "#polls";
              case "pitch": {
                const me = w.user ?? fail401();
                canReachOut(me);
                noSecrets(db, f.pitch ?? "");
                pitch(db, ev, me, { pollId: f.poll, pitch: linkPlace ? undefined : f.pitch, place: linkPlace, veto: f.veto ? [f.veto] : undefined }, url);
                return "#polls";
              }
              case "poll":
                createPoll(db, ev, w.user ?? fail401(), { q: f.q, options: (f.options ?? "").split("\n").map((x) => x.trim()).filter(Boolean), multi: !!f.multi, kind: "choice" }, url);
                return "#polls";
              case "bring":
                addBring(ev, w, [f.what ?? ""]);
                return "#bring";
              case "song": {
                const raw = (f.song ?? "").trim();
                const a = actor(ev, w);
                addSongs(db, ev, { ...a, userId: w.user?.id }, [/^https:\/\//i.test(raw) ? { url: raw } : { title: raw }]);
                return "#playlist";
              }
              case "upsong":
                upSong(ev, actor(ev, w), f.song ?? "", f.up !== "0");
                return "#playlist";
              case "delsong":
                removeSong(ev, actor(ev, w), f.song ?? "");
                return "#playlist";
              case "draw": {
                const me = w.user ?? fail401();
                drawStraws(db, ev, me, { for: f.for ?? "", options: (f.options ?? "").split(",").map((x) => x.trim()).filter(Boolean) }, url);
                return "#activity";
              }
              case "claim":
                claimBring(ev, w, f.item ?? "", f.claim === "1");
                return "#bring";
              case "paid":
                markPaid(ev, w, f.paid === "1");
                return "#chip";
              case "blast": {
                const audience = (["all", "going", "maybe", "invited"] as const).find((a) => a === f.audience) ?? "going";
                blast(db, ev, w.user ?? fail401(), f.text ?? "", audience);
                return "#activity";
              }
              case "guest": {
                const a = (["approve", "decline", "remove", "checkin", "uncheckin", "going", "waitlist", "refund"] as const).find((x) => x === f.a) as GuestAction | undefined;
                if (!a) throw new UserError("Unknown action.");
                guestAction(db, ev, w.user ?? fail401(), f.g ?? "", a, url);
                return f.back === "door" ? "door" : "#host";
              }
              case "invite": {
                const me2 = w.user ?? fail401();
                const ids = f._all.getAll("f").filter((x) => friendIds(db, me2.id).includes(x));
                if (!ids.length) throw new UserError("Pick someone to invite.");
                sendInvites(db, me2, ev.id, url, ids.map((x) => `@${userById(db, x).username}`));
                return "#host";
              }
              case "cancel":
                updateEvent(db, w.user ?? fail401(), ev.id, { cancel: true, note: f.note || undefined }, url);
                return "";
            }
            return undefined;
          });
          if (out === undefined) return text("Not found", 404);
          if (out === "door") return redirect(`/e/${evId}/door`);
          return back(undefined, out);
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          flash(e.message.slice(0, 200), true);
          return redirect(`/e/${evId}`);
        }
      }

      if (path === "/premium" || /^\/premium\/(done|manage)$/.test(path)) {
        const uid = tx((_, me) => me?.id);
        try {
          if (path === "/premium" && method === "GET") {
            const fl = takeFlash();
            return page(tx((db, me) => premiumPage(db, me, pay && { price: pay.priceLabel, feePercent: pay.feePercent }, fl)));
          }
          if (!uid) return redirect("/login");
          if (!pay) return page(messagePage("Not on sale yet", "Premium can't be bought on this Huddle yet."), 404);
          if (path === "/premium" && method === "POST") return redirect(await pay.startPremium(uid, url));
          if (path === "/premium/manage" && method === "POST") return redirect(await pay.portal(uid, url));
          if (path === "/premium/done" && method === "GET") return flash((await pay.returned(uid)) ? "You're on Premium." : "Stripe is still confirming your payment. Check back in a minute."), redirect("/premium");
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          return flash(e.message, true), redirect("/premium");
        }
        return text("Not found", 404);
      }

      if (path === "/admin" && method === "GET") {
        const out = tx((db, me) => (me && linked(db, me).some((x) => isOwner(x.id)) ? adminPage(db, me) : undefined));
        if (out) return page(out);
      }
      if ((m = path.match(/^\/admin\/(u_[\w-]+)\/premium$/)) && method === "POST") {
        const f = await form();
        const done = tx((db, me) => {
          const u = me && linked(db, me).some((x) => isOwner(x.id)) ? db.users.find((x) => x.id === m![1]) : undefined;
          if (u) grantPremium(u, f.on === "1");
          return u && `@${u.username} ${f.on === "1" ? "has Premium" : "no longer has Premium from you"}.`;
        });
        if (done) return flash(done), redirect(`/admin/${m[1]}`);
        return page(messagePage("Not found", "Nothing lives at this address."), 404);
      }
      if ((m = path.match(/^\/admin\/(u_[\w-]+)$/))) {
        const id = m[1];
        /** The person being edited, only for an owner. */
        const target = (db: DB, me: User | undefined) => (me && linked(db, me).some((x) => isOwner(x.id)) ? db.users.find((x) => x.id === id) : undefined);
        if (method === "POST" && tx((db, me) => !!target(db, me))) {
          const f = await form();
          try {
            const name = tx((db, me) => {
              const u = target(db, me)!;
              saveProfileForm(db, u, f, true);
              return u.username;
            });
            return flash(`Saved @${name}.`), redirect(`/admin/${id}`);
          } catch (e) {
            if (!(e instanceof UserError)) throw e;
            return page(tx((db, me) => profileForm(target(db, me)!, e.message, me)), 400);
          }
        }
        const out = method === "GET" && tx((db, me) => ((u) => u && profileForm(u, undefined, me))(target(db, me)));
        if (out) {
          const fl = takeFlash();
          return page(fl ? out.replace(/(<\/header>)/, `$1<div class="wrap"><div class="flash">${fl.text.replace(/[<>&]/g, "")}</div></div>`) : out);
        }
      }

      return page(messagePage("Not found", "Nothing lives at this address."), 404);
    } catch (e: any) {
      if (e instanceof HttpError) return withCookies(req.headers.get("x-huddle-js") ? json({ error: e.message }, e.status) : html(messagePage("That didn't work", e.message), e.status));
      if (e instanceof UserError) return withCookies(html(messagePage("That didn't work", e.message), 400));
      console.error(e);
      return html(messagePage("Something broke", "Sorry, that's on us. Try again in a moment."), 500);
    }
  };

  // Anything that changed an event may need its Huddle-made Zoom meeting or Meet made, moved or
  // deleted: settle that before answering, so the page or agent sees the link.
  return async (req, info) => {
    const res = await handle(req, info);
    if ((meet || pay) && req.method === "POST") {
      const base = (opts.publicUrl ?? new URL(req.url).origin).replace(/\/$/, "");
      await meet?.reconcile((p) => base + p);
      await pay?.reconcile((p) => base + p);
    }
    return res;
  };
}

const fail401 = (): never => {
  throw new UserError("Sign in as a host first.");
};

const COMMON = /^(initialize|ping|tools\/(list|call)|notifications\/(initialized|cancelled|progress))$/;
/** Keep what an agent's app says it can do, so we know which ones Huddle could push to. Never any arguments. */
async function noteClient(store: Store, userId: string, req: Request) {
  try {
    if (req.method === "GET") return void store.tx((db) => ((u) => u?.client && (u.client.streamAt = new Date().toISOString()))(db.users.find((x) => x.id === userId)));
    if (req.method !== "POST" || Number(req.headers.get("content-length") ?? 0) > FORM_MAX) return;
    const body = await req.clone().json();
    const s = (v: unknown, n = 40) => String(v ?? "").replace(/[^\w ./:+()-]/g, "").slice(0, n);
    for (const msg of [body].flat().slice(0, 10) as any[]) {
      const odd = typeof msg?.method === "string" && !COMMON.test(msg.method) ? s(msg.method) : undefined;
      if (msg?.method !== "initialize" && !odd) continue;
      store.tx((db) => {
        const u = db.users.find((x) => x.id === userId);
        if (!u) return;
        if (msg.method === "initialize") u.client = { name: s(msg.params?.clientInfo?.name) || "unknown", version: s(msg.params?.clientInfo?.version, 20), protocol: s(msg.params?.protocolVersion, 20), caps: Object.keys(msg.params?.capabilities ?? {}).slice(0, 12).map((k) => s(k)), asked: u.client?.asked, streamAt: u.client?.streamAt };
        else if (odd) {
          u.client ??= { name: "unknown", version: "", protocol: s(req.headers.get("mcp-protocol-version"), 20), caps: [] };
          if (!u.client.asked?.includes(odd) && (u.client.asked?.length ?? 0) < 10) u.client.asked = [...(u.client.asked ?? []), odd];
        }
      });
    }
  } catch {
    /* only a note: the MCP transport answers bad requests */
  }
}

/** Who is looking at an event page: the signed-in member, or someone holding a guest or personal invite link for it. */
function whoFor(db: DB, ev: EventRec, me: User | undefined, jar: Record<string, string>): Who {
  if (me) return { user: me, guest: guestOf(ev, me.id) };
  const t = jar[`hg_${ev.id}`];
  const g: Invite | undefined = t ? ev.invites.find((i) => i.token === t) : undefined;
  if (g?.userId) {
    const owner = db.users.find((x) => x.id === g.userId);
    if (owner) return { user: owner, guest: g };
  }
  return { guest: g };
}

/** The profile form's fields. An owner's edit leaves the person's private agent rules alone and is marked as theirs. */
function saveProfileForm(db: DB, me: User, f: Record<string, string> & { _all: URLSearchParams }, admin = false) {
  const prompts = [0, 1, 2].map((i) => ({ q: f[`pq${i}`] ?? "", a: f[`pa${i}`] ?? "" })).concat(me.prompts.slice(3)); // the form shows three
  applyProfile(db, me, {
    by: admin ? "admin" : "person",
    tz: admin && f.tzName?.trim() ? f.tzName.trim() : undefined,
    ...Object.fromEntries(["name", "username", "pronouns", "bio", "job", "homeArea", "availability", "food", "agentName", "agentPlatform", "birthday"].map((k) => [k, f[k] ?? ""])),
    username: f.username || undefined,
    name: f.name || undefined,
    agentName: f.agentName || undefined,
    agentPlatform: f.agentPlatform || undefined,
    interests: (f.interests ?? "").split(","),
    spots: (f.spots ?? "").split(","),
    prompts,
    vibe: { groupSize: f.groupSize, energy: f.energy },
    links: { instagram: f.instagram, spotify: /^https:\/\//.test(f.spotify ?? "") ? f.spotify : "", website: /^https?:\/\//.test(f.website ?? "") ? f.website : "" },
    rules: admin ? undefined : { busyDays: f._all.getAll("busy"), autoYes: (f.autoYes ?? "").split(","), autoNo: (f.autoNo ?? "").split(","), maxSpend: f.maxSpend ? Number(f.maxSpend) : undefined, autonomy: f.auto ? "auto" : "ask" },
  });
  if (!admin && !f.maxSpend) me.rules.maxSpend = undefined;
}

/** What the host form can offer: Premium, and whether tickets have somewhere to be paid. */
const sells = (db: DB, host: User) => ({ premium: isPremium(db, host), payouts: !!host.payouts?.ready, currency: host.payouts?.currency });

const num = (s?: string) => (s && s.trim() !== "" && !isNaN(Number(s)) ? Number(s) : undefined);

/** The host form's fields, as event settings. */
/** The host form's one "who it's for" choice, as settings. */
function sharingFrom(v?: string): Pick<Settings, "visibility" | "approval" | "tagAlong"> {
  if (v === "ask") return { visibility: "link", approval: true, tagAlong: false };
  if (v === "tagalong") return { visibility: "friends", approval: false, tagAlong: true };
  const vis = (["invite", "link", "friends"] as const).find((x) => x === v);
  return vis ? { visibility: vis, approval: false, tagAlong: false } : {};
}

function settingsFrom(f: Record<string, string> & { _all: URLSearchParams }, isNew: boolean): Settings {
  const chip = { amount: num(f.chipAmount), note: f.chipNote, venmo: f.venmo, cashapp: f.cashapp, paypal: f.paypal };
  return {
    title: f.title,
    emoji: f.emoji ?? "",
    theme: (f.theme as Settings["theme"]) || undefined,
    place: { name: f.placeName ?? "", address: f.address || undefined, url: f.placeUrl || undefined },
    placeShown: (["all", "name", "going"] as const).find((v) => v === f.placeShown),
    linkShown: (["all", "going"] as const).find((v) => v === f.linkShown),
    description: f.description ?? "",
    capacity: num(f.capacity),
    newFaces: num(f.newFaces) ?? (isNew ? undefined : null),
    waitlist: !!f.waitlist,
    maxPlusOnes: num(f.maxPlusOnes) ?? 0,
    ...sharingFrom(f.sharing),
    guestList: (["all", "guests", "count"] as const).find((v) => v === f.guestList),
    questions: (f.questions ?? "").split("\n"),
    chipIn: chip.amount || chip.venmo || chip.cashapp || chip.paypal ? chip : isNew ? undefined : null,
    // Only when the form had them (a free host's doesn't).
    ticketPrice: f.ticketPrice === undefined ? undefined : (num(f.ticketPrice) ?? null),
    invitation: f.lookWords === undefined ? undefined : { color: f.lookOn ? (f.lookColor ?? "") : "", words: f.lookWords },
    dressCode: f.dressCode ?? "",
    playlist: f.playlist ?? "",
    music: f.music ?? "",
    bookVenue: !!f.bookVenue,
    luckyCohost: !!f.luckyCohost,
    online: (CALL_PLATFORMS as readonly string[]).includes(f.platform ?? "") ? { platform: f.platform as CallPlatform, url: f.callUrl || undefined, how: f.callHow || undefined } : isNew ? undefined : null,
  };
}

/** Put a failed form's values back so the host doesn't lose them. */
function formEvent(f: Record<string, string>): Partial<EventRec> {
  return {
    title: f.title,
    emoji: f.emoji,
    theme: f.theme as EventRec["theme"],
    place: f.placeName || f.placeUrl ? { name: f.placeName ?? "", address: f.address, url: f.placeUrl } : undefined,
    description: f.description,
    dressCode: f.dressCode,
    ...(f.lookWords !== undefined ? { look: { color: f.lookOn ? f.lookColor : undefined, words: f.lookWords } } : {}),
    ...(num(f.ticketPrice) ? { tickets: { price: Math.round(num(f.ticketPrice)! * 100), currency: "" } } : {}),
    startsAt: f.startsAtIso || undefined,
    endsAt: f.endsAtIso || undefined,
    capacity: num(f.capacity),
    maxPlusOnes: num(f.maxPlusOnes) ?? 0,
    placeShown: (["all", "name", "going"] as const).find((v) => v === f.placeShown) ?? "name",
    waitlist: !!f.waitlist,
    ...sharingFrom(f.sharing),
    questions: (f.questions ?? "").split("\n").filter((q) => q.trim()).map((q, i) => ({ id: `q${i}`, q: q.replace(/\*$/, ""), required: q.trim().endsWith("*") })),
  } as Partial<EventRec>;
}
