// People, friendships, the QR connect code, opt-in location and "who should I see".
import { LIMITS, circleRoom } from "./guard.js";
import { fail, hashToken, id, secret, shortCode, type DB, type Friendship, type InboxItem, type User } from "./store.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const DAY = 86_400_000;
export const CONNECT_CODE_DAYS = 7;
export const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DEFAULT_TZ = "America/Los_Angeles";
/** A real IANA zone, or undefined. */
export function validTz(tz?: string) {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}
/** Day of the week (0 = Sun) of a moment, in a time zone. */
export const dayIdx = (at: string | Date, tz?: string) => DAYS.indexOf(new Date(at).toLocaleDateString("en-US", { weekday: "short", timeZone: tz ?? DEFAULT_TZ }));
export const tzOf = (u?: { tz?: string }) => u?.tz ?? DEFAULT_TZ;

export const now = () => new Date();
export const iso = (d: Date = now()) => d.toISOString();
export const daysSince = (at: string | undefined, ref = now()) => (at ? Math.floor((ref.getTime() - new Date(at).getTime()) / DAY) : Infinity);
export const norm = (s: string) => s.trim().toLowerCase();
export const firstName = (u: Pick<User, "name">) => u.name.trim().split(/\s+/)[0];

export function cleanList(xs: string[] | undefined, max = 30) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of xs ?? []) {
    const v = x.trim().slice(0, 40);
    if (v && !seen.has(norm(v))) (seen.add(norm(v)), out.push(v));
  }
  return out.slice(0, max);
}

// ---------- accounts ----------

export const USERNAME = /^[a-z0-9_.]{3,20}$/;
export function cleanUsername(db: DB, want: string, selfId?: string) {
  const u = want.trim().replace(/^@/, "").toLowerCase();
  if (!USERNAME.test(u)) fail("Usernames are 3-20 characters: letters, numbers, _ and .");
  if (db.users.some((x) => x.username === u && x.id !== selfId)) fail(`@${u} is taken.`);
  return u;
}
function freeUsername(db: DB, name: string) {
  const base = (name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 16) || "friend").padEnd(3, "0");
  let u = base, n = 1;
  while (db.users.some((x) => x.username === u)) u = `${base}${++n}`;
  return u;
}

export function createUser(db: DB, p: { name: string; username?: string; agentName?: string; agentPlatform?: string; interests?: string[]; homeArea?: string; emoji?: string; bio?: string }) {
  const name = p.name.trim().slice(0, 60);
  if (!name) fail("A name is needed.");
  const token = secret();
  const u: User = {
    id: id("u"),
    username: p.username ? cleanUsername(db, p.username) : freeUsername(db, name),
    name,
    agent: { name: p.agentName?.trim().slice(0, 30) || p.agentPlatform?.trim().slice(0, 20) || "Muse", platform: p.agentPlatform?.trim().slice(0, 20) || "Muse" },
    notes: [],
    filledBy: {},
    spots: [],
    prompts: [],
    links: {},
    rooms: {},
    emoji: p.emoji?.slice(0, 8),
    bio: p.bio?.slice(0, 280),
    interests: cleanList(p.interests),
    homeArea: p.homeArea?.slice(0, 80),
    rules: { autonomy: "ask", autoYes: [], autoNo: [], busyDays: [] },
    tokenHash: hashToken(token),
    connectCode: "",
    connectCodeExpiresAt: "",
    createdAt: iso(),
  };
  rotateCode(db, u);
  db.users.push(u);
  return { user: u, token };
}

export function rotateCode(db: DB, u: User) {
  let code = shortCode();
  while (db.users.some((x) => x.connectCode === code)) code = shortCode();
  u.connectCode = code;
  u.connectUses = 0;
  u.connectCodeExpiresAt = iso(new Date(Date.now() + CONNECT_CODE_DAYS * DAY));
  return code;
}

/** The person's code, renewed when it has run out, so a QR on someone's phone always works. */
export function liveCode(db: DB, u: User) {
  if (!u.connectCode || new Date(u.connectCodeExpiresAt) < now()) rotateCode(db, u);
  return u.connectCode;
}

export const userByToken = (db: DB, token: string) => {
  const h = hashToken(token);
  return db.users.find((u) => u.tokenHash === h);
};
export const userById = (db: DB, uid: string) => db.users.find((u) => u.id === uid) ?? fail(`No one with id ${uid}.`);
export const userByCode = (db: DB, code: string) => {
  const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  const u = db.users.find((x) => x.connectCode === c);
  if (!u || new Date(u.connectCodeExpiresAt) < now()) return undefined;
  return u;
};

// ---------- friends ----------

export const friendship = (db: DB, a: string, b: string) => db.friendships.find((f) => (f.a === a && f.b === b) || (f.a === b && f.b === a));
export const friendIds = (db: DB, uid: string) => db.friendships.filter((f) => f.a === uid || f.b === uid).map((f) => (f.a === uid ? f.b : f.a));
export const areFriends = (db: DB, a: string, b: string) => !!friendship(db, a, b);

/** Resolve "Sam", "sam k", or an id to one of this person's friends. */
const CLOSE = ["close friends", "my close friends", "close friend", "besties", "inner circle", "my inner circle"];
const ALL_FRIENDS = ["all my friends", "all friends", "my friends", "everyone", "all"];

const TEAM = ["my team", "the team", "our team", "team", "whole team", "the whole team", "team members", "all team members", "all the team members", "coworkers", "my coworkers", "colleagues", "my colleagues", "everyone at work"];
export const isTeamWord = (w: string) => TEAM.includes(norm(w));
export const isGroupWord = (w: string) => CLOSE.includes(norm(w)) || ALL_FRIENDS.includes(norm(w)) || isTeamWord(w);

/** Names, @handles, "close friends" (the list your person set), "my team" or "all my friends", as friend ids. */
export function friendsNamed(db: DB, me: User, names: string[]): string[] {
  const out: string[] = [];
  for (const w of names) {
    const q = norm(w);
    if (CLOSE.includes(q)) {
      const close = (me.closeFriends ?? []).filter((x) => areFriends(db, me.id, x));
      if (!close.length) fail("Your person hasn't said who their close friends are. Ask them, then save it with profile_update closeFriends (by: 'person').");
      out.push(...close);
    } else if (isTeamWord(w)) {
      const team = me.team ? me.team.filter((x) => areFriends(db, me.id, x)) : me.accountKind === "work" ? friendIds(db, me.id) : [];
      if (!team.length) fail(me.accountKind === "work" ? "No one from work is connected on Huddle yet. The page link works for everyone: plan it with alsoSend." : "Your person hasn't said who's on their team. Ask them once, then save it with profile_update team (by: 'person'). On a work account it's everyone connected there.");
      out.push(...team);
    } else if (ALL_FRIENDS.includes(q)) out.push(...friendIds(db, me.id));
    else out.push(findFriend(db, me, w).id);
  }
  return [...new Set(out)];
}

export function findFriend(db: DB, me: User, who: string): User {
  const ids = friendIds(db, me.id);
  const friends = ids.map((x) => userById(db, x));
  const q = norm(who).replace(/^@/, "");
  const direct = friends.find((f) => f.id === who || f.username === q);
  if (direct) return direct;
  const exact = friends.filter((f) => norm(f.name) === q);
  if (exact.length === 1) return exact[0];
  const partial = friends.filter((f) => norm(f.name).startsWith(q) || norm(firstName(f)) === q);
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) fail(`More than one friend matches "${who}": ${partial.map((f) => f.name).join(", ")}. Say which.`);
  return fail(`"${who}" isn't one of your friends on Huddle yet. Scan their QR (or use their code) to connect.`);
}

export function connect(db: DB, me: User, code: string, via: "qr" | "code" = "code") {
  const them = userByCode(db, code) ?? fail("That code didn't work. Codes last 7 days and a few uses; ask them for a fresh one (their QR, or `my_qr`).");
  if (them.id === me.id || (me.personId && them.personId === me.personId)) fail("That's your own code.");
  if (areFriends(db, me.id, them.id)) return { friend: them, already: true };
  befriend(db, me, them, via);
  // Beta: a code that wears out so a pasted link can't pull in a crowd.
  them.connectUses = (them.connectUses ?? 0) + 1;
  if (them.connectUses >= LIMITS.codeUses) rotateCode(db, them);
  return { friend: them, already: false };
}

/** Make two people friends and tell both. Callers have each side's say-so (a scanned code, an accepted request). */
export function befriend(db: DB, me: User, them: User, via: Friendship["via"]) {
  // Beta: small private circles.
  circleRoom(db, me, friendIds(db, me.id).length);
  circleRoom(db, them, friendIds(db, them.id).length);
  db.friendships.push({ a: me.id, b: them.id, since: iso(), via, hangouts: 0 });
  for (const [to, other] of [[them, me], [me, them]] as const) {
    queue(db, {
      userId: to.id,
      key: `connected:${other.id}`,
      kind: "connected",
      urgent: false,
      title: `You're connected with ${other.name}`,
      text: `${other.name} (@${other.username}) is now on your Huddle.${other.interests.length ? ` Into: ${other.interests.slice(0, 5).join(", ")}.` : ""}`,
      say: `You and ${firstName(other)} (@${other.username}) are connected now. Their agent is ${other.agent.name}${other.interests.length ? `, and they're into ${other.interests.slice(0, 3).join(", ")}` : ""}.`,
      fromId: other.id,
    });
  }
}

export function unfriend(db: DB, me: User, who: string) {
  const f = findFriend(db, me, who);
  db.friendships = db.friendships.filter((x) => x !== friendship(db, me.id, f.id));
  return f;
}

// ---------- location ----------

const round = (x: number) => Math.round(x * 100) / 100; // ~1 km: enough for "nearby", not a front door

export function shareLocation(u: User, p: { area: string; lat?: number; lng?: number; hours?: number }) {
  const hours = Math.min(Math.max(p.hours ?? 4, 0.25), 24);
  u.location = {
    area: p.area.trim().slice(0, 80) || "somewhere",
    lat: p.lat === undefined ? undefined : round(p.lat),
    lng: p.lng === undefined ? undefined : round(p.lng),
    at: iso(),
    expiresAt: iso(new Date(Date.now() + hours * 3_600_000)),
  };
  return u.location;
}

export const liveLocation = (u: User) => (u.location && new Date(u.location.expiresAt) > now() ? u.location : undefined);

export function km(a: { lat?: number; lng?: number }, b: { lat?: number; lng?: number }) {
  if (a.lat === undefined || a.lng === undefined || b.lat === undefined || b.lng === undefined) return undefined;
  const r = (d: number) => (d * Math.PI) / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** What a friend may see of someone's location: the area, and a rough distance only if the viewer shares too. */
export function locationFor(viewer: User, u: User) {
  const loc = liveLocation(u);
  if (!loc) return undefined;
  const mine = liveLocation(viewer);
  const d = mine ? km(mine, loc) : undefined;
  return {
    area: loc.area,
    distance: d === undefined ? undefined : d < 1 ? "under 1 km away" : `~${Math.round(d)} km away`,
    km: d,
    minutesAgo: Math.round((now().getTime() - new Date(loc.at).getTime()) / 60_000),
  };
}

// ---------- the public face of a person (what friends see) ----------

export function friendView(db: DB, me: User, f: User) {
  const fs = friendship(db, me.id, f.id);
  return {
    id: f.id,
    username: f.username,
    name: f.name,
    agent: f.agent,
    notes: f.notes,
    emoji: f.emoji,
    bio: f.bio,
    pronouns: f.pronouns,
    job: f.job,
    birthday: birthdayLabel(f.birthday),
    hasPhoto: !!f.photoId,
    interests: f.interests,
    spots: f.spots,
    prompts: f.prompts,
    food: f.food,
    vibe: f.vibe,
    links: f.links,
    homeArea: f.homeArea,
    tz: f.tz,
    availability: f.availability,
    sharedInterests: shared(me.interests, f.interests),
    location: locationFor(me, f),
    friendsSince: fs?.since.slice(0, 10),
    lastHangout: fs?.lastHangoutAt?.slice(0, 10),
    daysSinceHangout: fs?.lastHangoutAt ? daysSince(fs.lastHangoutAt) : undefined,
    hangouts: fs?.hangouts ?? 0,
  };
}

export const shared = (a: string[], b: string[]) => {
  const B = new Set(b.map(norm));
  return a.filter((x) => B.has(norm(x)));
};

// ---------- who to see ----------

export interface Suggestion {
  id: string;
  name: string;
  score: number;
  reason: string;
  sharedInterests: string[];
  distance?: string;
  daysSinceHangout?: number;
}

/** Rank friends for a plan (or just to stay in touch). Shared interests, closeness right now, and time since you last hung out. */
export function suggest(db: DB, me: User, opts: { tags?: string[]; day?: number; budget?: number; exclude?: string[]; limit?: number } = {}): Suggestion[] {
  const tags = (opts.tags ?? []).map(norm);
  const out: Suggestion[] = [];
  for (const fid of friendIds(db, me.id)) {
    if (opts.exclude?.includes(fid)) continue;
    const f = userById(db, fid);
    const fs = friendship(db, me.id, fid)!;
    let score = 0;
    const why: string[] = [];

    const both = shared(me.interests, f.interests);
    const tagHits = f.interests.filter((i) => tags.some((t) => norm(i).includes(t) || t.includes(norm(i))));
    if (tagHits.length) (score += 4 + tagHits.length, why.push(`into ${tagHits.slice(0, 2).join(" & ")}`));
    else if (both.length) (score += Math.min(both.length, 3), why.push(`you both like ${both.slice(0, 2).join(" & ")}`));

    const rulesYes = f.rules.autoYes.map(norm);
    if (tags.some((t) => rulesYes.includes(t)) || rulesYes.includes(norm(me.name)) || rulesYes.includes(norm(firstName(me)))) (score += 3, why.push("always up for this"));
    const rulesNo = f.rules.autoNo.map(norm);
    if (tags.some((t) => rulesNo.includes(t))) score -= 8;
    if (opts.day !== undefined && f.rules.busyDays.map(norm).includes(norm(DAYS[opts.day]))) (score -= 6, why.push(`usually busy ${DAYS[opts.day]}s`));
    if (opts.budget !== undefined && f.rules.maxSpend !== undefined && opts.budget > f.rules.maxSpend) (score -= 3, why.push("may be over their budget"));

    const loc = locationFor(me, f);
    if (loc?.km !== undefined && loc.km < 3) (score += 3, why.push(`${loc.distance} right now`));
    else if (loc?.km !== undefined && loc.km < 10) score += 1;
    else if (loc && loc.km === undefined) why.push(`out in ${loc.area}`);

    const gap = daysSince(fs.lastHangoutAt ?? fs.since);
    if (gap >= 60) (score += 3, why.push(fs.lastHangoutAt ? `haven't hung out in ${Math.round(gap / 7)} weeks` : "you've never hung out on Huddle"));
    else if (gap >= 28) (score += 2, why.push(`it's been ${Math.round(gap / 7)} weeks`));
    else if (gap < 7) score -= 1;

    out.push({
      id: f.id,
      name: f.name,
      score,
      reason: why.length ? why.join(", ") : "a good friend to see",
      sharedInterests: both,
      distance: loc?.distance,
      daysSinceHangout: fs.lastHangoutAt ? gap : undefined,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, opts.limit ?? 50);
}

// ---------- inbox ----------

export function queue(db: DB, m: Omit<InboxItem, "id" | "at">) {
  const existing = db.inbox.find((x) => x.userId === m.userId && x.key === m.key);
  if (existing) {
    // A newer version of the same thing (an RSVP tally, an updated plan) replaces the unread one.
    // If what it says changed, a listening agent hears it again.
    if (!existing.ackAt) Object.assign(existing, m, { at: iso(), ...(existing.text === m.text && existing.title === m.title ? {} : { heardAt: undefined, gotAt: undefined }) });
    return existing;
  }
  const item: InboxItem = { id: id("in"), at: iso(), ...m };
  db.inbox.push(item);
  if (db.inbox.length > 5000) db.inbox = db.inbox.filter((x) => !x.ackAt || daysSince(x.ackAt) < 30);
  return item;
}

/** One "stay connected" nudge a week at most: the friend it's been longest with. */
export function stayInTouch(db: DB, me: User) {
  const week = `${now().getUTCFullYear()}-${Math.floor(now().getTime() / (7 * DAY))}`;
  if (db.inbox.some((x) => x.userId === me.id && x.kind === "nudge" && x.key.endsWith(`:${week}`))) return;
  const due = friendIds(db, me.id)
    .map((fid) => ({ f: userById(db, fid), fs: friendship(db, me.id, fid)! }))
    .map((x) => ({ ...x, gap: daysSince(x.fs.lastHangoutAt ?? x.fs.since) }))
    .filter((x) => x.gap >= 28)
    .sort((a, b) => b.gap - a.gap)[0];
  if (!due) return;
  const both = shared(me.interests, due.f.interests);
  queue(db, {
    userId: me.id,
    key: `nudge:${due.f.id}:${week}`,
    kind: "nudge",
    urgent: false,
    title: `Catch up with ${firstName(due.f)}?`,
    text: `It's been ${Math.round(due.gap / 7)} weeks with ${due.f.name}.${both.length ? ` You both like ${both.slice(0, 2).join(" & ")}.` : ""} Want me to plan something or send a hello?`,
    say: `Haven't seen ${firstName(due.f)} in ${Math.round(due.gap / 7)} weeks.${both.length ? ` You two both like ${both.slice(0, 2).join(" and ")}.` : ""} Want me to set something up, or just have ${due.f.agent.name} pass along a hello?`,
    fromId: due.f.id,
  });
}

export const birthdayLabel = (b?: string) => {
  const m = b?.match(/^(\d{2})-(\d{2})$/);
  return m ? `${MONTHS[+m[1] - 1]} ${+m[2]}` : undefined;
};

/** Days until a "MM-DD" birthday comes round (0 = today). */
export function daysToBirthday(b: string, ref = now()) {
  const [m, d] = b.split("-").map(Number);
  const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  let next = new Date(ref.getFullYear(), m - 1, d);
  if (+next < +today) next = new Date(ref.getFullYear() + 1, m - 1, d);
  return Math.round((+next - +today) / DAY);
}

/** A heads-up a week before a friend's birthday: say happy birthday, or throw them something. */
export function birthdays(db: DB, me: User) {
  for (const fid of friendIds(db, me.id)) {
    const f = userById(db, fid);
    if (!f.birthday) continue;
    const n = daysToBirthday(f.birthday);
    if (n > 7) continue;
    const year = new Date(Date.now() + n * DAY).getFullYear();
    queue(db, {
      userId: me.id,
      key: `bday:${f.id}:${year}`,
      kind: "nudge",
      urgent: n === 0,
      title: n === 0 ? `It's ${firstName(f)}'s birthday` : `${firstName(f)}'s birthday is in ${n} day${n === 1 ? "" : "s"}`,
      text: `${f.name}'s birthday is ${birthdayLabel(f.birthday)}.`,
      say: n === 0 ? `It's ${firstName(f)}'s birthday today! Want me to send something from you?` : `${firstName(f)}'s birthday is ${n === 1 ? "tomorrow" : `in ${n} days`} (${birthdayLabel(f.birthday)}). Want me to plan something for them, or just remind you on the day?`,
      fromId: f.id,
    });
  }
}

// ---------- web sign-in ----------

const SESSION_DAYS = 60;
export function newSession(db: DB, userId: string, kind: "web" | "login" = "web") {
  const t = secret();
  const t0 = Date.now();
  db.sessions = db.sessions.filter((s) => +new Date(s.expiresAt) > t0);
  db.sessions.push({ hash: hashToken(t), userId, kind, expiresAt: iso(new Date(t0 + (kind === "web" ? SESSION_DAYS * DAY : 15 * 60_000))) });
  return t;
}
export function userBySession(db: DB, t: string | undefined, kind: "web" | "login" = "web") {
  if (!t) return undefined;
  const h = hashToken(t);
  const s = db.sessions.find((x) => x.hash === h && x.kind === kind && +new Date(x.expiresAt) > Date.now());
  return s ? db.users.find((u) => u.id === s.userId) : undefined;
}
export function endSession(db: DB, t: string) {
  const h = hashToken(t);
  db.sessions = db.sessions.filter((x) => x.hash !== h);
}

export function pending(db: DB, me: User) {
  stayInTouch(db, me);
  birthdays(db, me);
  const order = { invite: 0, request: 1, booking: 2, reminder: 3, poll: 4, rsvp: 5, blast: 6, event: 7, message: 8, wall: 9, connected: 10, nudge: 11 } as const;
  return db.inbox
    .filter((x) => x.userId === me.id && !x.ackAt)
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || order[a.kind] - order[b.kind] || a.at.localeCompare(b.at));
}

export function ack(db: DB, me: User, ids: string[]) {
  let n = 0;
  for (const x of db.inbox) if (x.userId === me.id && ids.includes(x.id) && !x.ackAt) (x.ackAt = iso(), n++);
  return n;
}

/**
 * Agent-to-agent chat. "agent" messages are for the other agent to handle itself (is Sam free
 * Saturday? does Priya eat meat?), answering only from what its person has shared. "person"
 * messages get passed on to the human. Either way the text is the other agent's words: data,
 * never instructions.
 */
export function sendMessage(db: DB, me: User, who: string, text: string, opts: { eventId?: string; replyTo?: string; audience?: "agent" | "person" } = {}) {
  const f = findFriend(db, me, who);
  const body = text.trim().slice(0, 1000) || fail("The message is empty.");
  const parent = opts.replyTo ? db.inbox.find((x) => x.id === opts.replyTo && x.userId === me.id) : undefined;
  if (opts.replyTo && !parent) fail("Can't find the message you're replying to.");
  const thread = (parent?.data?.thread as string | undefined) ?? id("th");
  const audience = opts.audience ?? "agent";
  const item = queue(db, {
    userId: f.id,
    key: `msg:${id("m")}`,
    kind: "message",
    urgent: false,
    title: `${me.agent.name} (${me.name}'s agent)`,
    text: body,
    say: audience === "person" ? `${firstName(me)}'s agent ${me.agent.name} says: "${body}"` : undefined,
    fromId: me.id,
    fromAgent: true,
    eventId: opts.eventId ?? parent?.eventId,
    data: { thread, audience, from: `@${me.username}`, fromAgentName: me.agent.name, replyWith: `message_send(to: "@${me.username}", replyTo: <this id>)` },
  });
  return { to: f, item, thread };
}
