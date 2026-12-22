// Structural safety. Everything here runs on the server, the same way every time, before anything
// is saved. None of it asks a model to be careful: an agent can't be talked out of these, and agents
// don't need extra warnings to stay safe, so they can stay relaxed and helpful.
//
//   1. Clean text: hidden characters, HTML and markdown images are stripped from everything people
//      and agents write, so nothing invisible or auto-loading can ride along to another person's agent.
//   2. Known links only: a link has to be https and on a site Huddle knows (maps, reviews, video
//      calls, music, tickets). Anything else in free text is removed; in a link field it's refused.
//   3. No secrets out: text that would be shown to someone else can't carry a Huddle key, a sign-in
//      link, an API key, a private key, a card number, or a Zoom or Google token or app secret
//      (including the exact tokens of every account people have connected).
//   4. Small private circles: a cap on friends, connect codes that wear out, a join cooldown, and a
//      limit on how fast agents can message each other.
import { createHash } from "node:crypto";
import { fail, type DB, type User } from "./store.js";

const HOUR = 3_600_000;
const num = (v: unknown, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);

/** Beta limits. Set from the environment at startup (FRIEND_CAP, JOIN_COOLDOWN_HOURS, CODE_USES). */
export const LIMITS = {
  /** Most friends one person can have during the beta. */
  friendCap: 20,
  /** Hours a new account waits before it can invite, message or post. 0 during the beta. */
  joinCooldownHours: 0,
  /** A connect code works for this many new connections, then a fresh one is made. */
  codeUses: 5,
  /** Messages one agent can send another in an hour, and to everyone in an hour. */
  messagesPerPairHour: 20,
  messagesPerHour: 60,
  /** Posts, replies and pitches one person can make on one event in an hour. */
  postsPerEventHour: 30,
  /** Tag-along plans a person can tell all their friends about in a day. */
  broadcastsPerDay: 3,
  /** Songs one person can add to one event's playlist, and songs on it in all. */
  songsPerPerson: 10,
  songsPerEvent: 150,
  /** Most people a free account can invite to one plan (Premium has no limit). */
  freeInvites: 7,
  /** Account ids of Huddle's owners, who always have Premium. */
  owners: [] as string[],
  /** Huddle's own host, so its links are allowed, and its address without a trailing slash. */
  selfHost: "",
  site: "",
};

export function configure(env: Record<string, unknown>, publicUrl?: string) {
  LIMITS.friendCap = num(env.FRIEND_CAP, LIMITS.friendCap);
  LIMITS.joinCooldownHours = num(env.JOIN_COOLDOWN_HOURS, LIMITS.joinCooldownHours);
  LIMITS.codeUses = num(env.CODE_USES, LIMITS.codeUses);
  LIMITS.freeInvites = num(env.FREE_INVITES, LIMITS.freeInvites);
  LIMITS.owners = String(env.OWNER_IDS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (publicUrl) {
    LIMITS.site = publicUrl.replace(/\/+$/, "");
    try {
      LIMITS.selfHost = new URL(publicUrl).host;
    } catch {
      /* keep */
    }
  }
}

// ---------- 1. clean text ----------

// Invisible and direction-changing characters, C0/C1 controls (not \n or \t), Hangul fillers, variation
// selectors other than the emoji ones, and the Unicode "tag" block (used to hide text) except inside a
// flag like 🏴󠁧󠁢󠁳󠁣󠁴󠁿. A zero-width joiner survives only between two emoji (👨‍👩‍👧).
const INVISIBLE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0D\uFEFF\uFFA0\uFFF0-\uFFFB\u{E0100}-\u{E01EF}]|(?<!\p{Extended_Pictographic}\uFE0F?)\u200D|\u200D(?!\p{Extended_Pictographic})|(?<!\u{1F3F4}[\u{E0020}-\u{E007E}]*)[\u{E0000}-\u{E007F}]/gu;

export const stripInvisible = (s: string) => s.replace(INVISIBLE, "");

const URL_IN_TEXT = /\b(?:(?:https?|ftp|file|data|javascript|vbscript):|www\.)[^\s<>()[\]"']+/gi;

/**
 * Free text someone writes for others to read: an event description, a post, a message, a pitch.
 * Hidden characters, HTML tags and markdown images go; markdown links become their words; links to
 * sites Huddle doesn't know become "(link removed)". Ordinary words, emoji and punctuation are untouched.
 */
export function cleanText(s: string) {
  return stripInvisible(s)
    .replace(/!\[([^\]]{0,200})\]\([^)]*\)/g, "$1")
    .replace(/<\/?[a-z!][^>]{0,300}>/gi, "")
    .replace(/\[([^\]]{1,200})\]\(\s*([^)\s]+)[^)]*\)/g, (_, words: string, link: string) => (linkOk(link) ? `${words} (${link})` : words))
    .replace(URL_IN_TEXT, (u) => (linkOk(u) ? u : "(link removed)"))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
}

// ---------- 2. known links only ----------

export type LinkKind = "call" | "place" | "music" | "tickets" | "social";

const SITES: Record<LinkKind, string[]> = {
  call: ["zoom.us", "zoom.com", "meet.google.com", "discord.gg", "discord.com", "teams.microsoft.com", "teams.live.com", "facetime.apple.com", "meet.jit.si", "whereby.com", "chat.whatsapp.com", "call.whatsapp.com", "twitch.tv", "youtube.com", "youtu.be", "steamcommunity.com"],
  place: [
    "maps.google.com", "maps.app.goo.gl", "maps.apple.com", "maps.apple", "share.google", "openstreetmap.org", "citymapper.com", "what3words.com",
    "yelp.com", "tripadvisor.com", "opentable.com", "resy.com", "exploretock.com", "sevenrooms.com", "thefork.com", "beliapp.com", "theinfatuation.com", "timeout.com", "guide.michelin.com", "eater.com",
  ],
  music: ["open.spotify.com", "spotify.link", "music.apple.com", "soundcloud.com", "tidal.com", "music.youtube.com", "bandcamp.com"],
  tickets: ["eventbrite.com", "lu.ma", "luma.com", "partiful.com", "ticketmaster.com", "livenation.com", "dice.fm", "ra.co", "seatgeek.com", "stubhub.com", "axs.com", "meetup.com", "feverup.com", "fandango.com"],
  social: ["instagram.com", "tiktok.com", "x.com", "twitter.com", "threads.net", "linkedin.com"],
};
/** Sites that are only allowed under one path: Google Maps lives at google.com/maps. */
const PATHS: Record<string, string> = { "google.com": "/maps", "goo.gl": "/maps" };
const ALL = Object.values(SITES).flat();

const onSite = (host: string, site: string) => host === site || host.endsWith(`.${site}`);

function parse(u: string) {
  try {
    const x = new URL(/^www\./i.test(u) ? `https://${u}` : u);
    return x;
  } catch {
    return undefined;
  }
}

/** Is this an https link to a site Huddle knows (or to Huddle itself)? */
export function linkOk(u: string, kinds?: LinkKind[]) {
  const x = parse(u.trim());
  if (!x || x.protocol !== "https:" || x.username || x.password || x.port) return false;
  const host = x.hostname.toLowerCase();
  if (LIMITS.selfHost && x.host === LIMITS.selfHost) return true;
  const sites = kinds ? kinds.flatMap((k) => SITES[k]) : ALL;
  if (sites.some((s) => onSite(host, s))) return true;
  return (!kinds || kinds.includes("place")) && Object.entries(PATHS).some(([s, p]) => onSite(host, s) && x.pathname.startsWith(p));
}

const KIND_WORDS: Record<LinkKind, string> = { call: "video call or stream", place: "maps or reviews", music: "music", tickets: "tickets", social: "social" };

/** A link field: trimmed, https, on a known site of the right kind. Refused (with a reason) otherwise. */
export function safeUrl(s: string | undefined, kinds: LinkKind[], what = "link") {
  if (!s?.trim()) return undefined;
  const v = stripInvisible(s).trim().slice(0, 300);
  if (!/^https:\/\/[^\s<>"]+$/i.test(v)) fail(`The ${what} has to be a full https:// link.`);
  if (!linkOk(v, kinds)) fail(`Huddle only links to sites it knows for ${kinds.map((k) => KIND_WORDS[k]).join(" or ")} (like ${kinds.flatMap((k) => SITES[k]).slice(0, 4).join(", ")}). "${parse(v)?.hostname ?? v.slice(0, 40)}" isn't one of them.`);
  return v;
}

// ---------- 3. no secrets out ----------

const KEY_SHAPES = [
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/, // OpenAI / Anthropic keys
  /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/, // Slack
  /\bAKIA[0-9A-Z]{16}\b/, // AWS
  /\bAIza[0-9A-Za-z_-]{30,}/, // Google
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/, // JWT (Zoom's tokens are these)
  /\bya29\.[A-Za-z0-9_-]{20,}/, // Google access token
  /(?:^|[^\w/])1\/\/0[A-Za-z0-9_-]{20,}/, // Google refresh token
  /\bGOCSPX-[A-Za-z0-9_-]{16,}/, // Google client secret
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b\d{3}-\d{2}-\d{4}\b/, // US SSN
];
const HUDDLE_SECRET_PATHS = /\/(?:mcp\/u|login|muse)\/[\w-]{20,}/i;

function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) (d *= 2), d > 9 && (d -= 9);
    sum += d;
  }
  return sum % 10 === 0;
}

const sha = (t: string) => createHash("sha256").update(t).digest("hex");

/** Hashes of secrets that live only in memory: app client secrets and short-lived access tokens. */
const RUNTIME = new Set<string>();
/** Remember a secret so secretIn refuses it exactly, whatever its shape. Only its hash is kept. */
export function rememberSecret(s: string | undefined) {
  if (!s || s.length < 12) return;
  RUNTIME.add(sha(s));
  if (RUNTIME.size > 2000) RUNTIME.delete(RUNTIME.values().next().value!);
}
export const secretHash = sha;

/** What looks like a secret in this text, if anything. Huddle's own keys are checked exactly. */
export function secretIn(db: DB, s: string): string | undefined {
  if (HUDDLE_SECRET_PATHS.test(s)) return "a Huddle key or sign-in link";
  if (KEY_SHAPES.some((r) => r.test(s))) return "a password or API key";
  // Card numbers: 15-16 digits on a card network's prefix that pass the Luhn check. Booking and
  // confirmation numbers rarely look like that.
  for (const m of s.matchAll(/\b[3-6](?:[ -]?\d){14,15}\b/g)) {
    const d = m[0].replace(/\D/g, "");
    if ((d.length === 15 || d.length === 16) && luhn(d) && !/^(\d)\1+$/.test(d)) return "a card number";
  }
  const words = s.match(/[A-Za-z0-9_-]{16,64}/g);
  if (words) {
    const keys = new Set([...db.users.map((u) => u.tokenHash), ...db.sessions.map((x) => x.hash)]);
    if (words.some((w) => keys.has(sha(w)))) return "a Huddle key or sign-in link";
  }
  // Connected Zoom and Google accounts: their tokens are checked exactly, as are the app's secrets.
  const long = s.match(/[A-Za-z0-9._~+/=-]{12,}/g);
  if (long && (db.accounts.length || RUNTIME.size)) {
    const keys = new Set([...db.accounts.flatMap((a) => a.hashes), ...RUNTIME]);
    if (long.some((w) => keys.has(sha(w)) || keys.has(sha(w.replace(/[.=]+$/, ""))))) return "a password or API key";
  }
  return undefined;
}

export function noSecrets(db: DB, s: string) {
  const what = secretIn(db, s);
  if (what) fail(`That has what looks like ${what} in it, so Huddle won't pass it on. Leave that part out.`);
}

/** Every string in a tool's arguments, for the secret check. */
export function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out);
  return out;
}

/** Keys whose value is a link, a code or an id: those keep their exact characters (minus hidden ones). */
const EXACT = new Set(["url", "link", "playlist", "website", "spotify", "instagram", "code", "to", "eventId", "pollId", "guestId", "replyTo", "deletePost", "itemId", "copyFrom", "startsAt", "endsAt", "rsvpBy", "closesAt", "tz", "username", "id", "ids", "optionIds", "vote", "veto", "pick", "venmo", "cashapp", "paypal", "birthday", "dateOptions", "react"]);

/** Clean every string argument before a tool sees it. Free text gets cleanText; links and ids only lose hidden characters. */
export function cleanArgs<T>(v: T, key = ""): T {
  if (typeof v === "string") return (EXACT.has(key) ? stripInvisible(v) : cleanText(v)) as T;
  if (Array.isArray(v)) return v.map((x) => cleanArgs(x, key)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanArgs(x, k)])) as T;
  return v;
}

// ---------- 4. small private circles ----------

/** During the join cooldown a new account can set itself up and say yes to things, but not reach out. */
export function canReachOut(me: User) {
  const until = +new Date(me.createdAt) + LIMITS.joinCooldownHours * HOUR;
  if (Date.now() < until) fail(`New accounts can start inviting, messaging and posting ${new Date(until).toUTCString().replace(/:\d\d GMT$/, " UTC")}. Until then you can fill in the profile and answer invites.`);
}

export function circleRoom(db: DB, u: User, friends: number) {
  if (friends >= LIMITS.friendCap) fail(`${u.name} already has ${LIMITS.friendCap} friends on Huddle, the most anyone can have during the beta. Someone has to unfriend first.`);
}

/** Stop two agents from looping, and any one agent from flooding. */
export function messageBudget(db: DB, me: User, toId: string) {
  const since = Date.now() - HOUR;
  const mine = db.inbox.filter((x) => x.kind === "message" && x.fromId === me.id && +new Date(x.at) > since);
  if (mine.filter((x) => x.userId === toId).length >= LIMITS.messagesPerPairHour) fail("You two have traded a lot of messages in the last hour. Give it a little while, or sum up what's left in one message.");
  if (mine.length >= LIMITS.messagesPerHour) fail("That's a lot of messages this hour. Give it a little while.");
}

export function postBudget(posts: Array<{ by: string; at: string }>, actor: string) {
  const since = Date.now() - HOUR;
  if (posts.filter((p) => p.by === actor && +new Date(p.at) > since).length >= LIMITS.postsPerEventHour) fail("That's a lot of posts on this event this hour. Give it a little while.");
}
