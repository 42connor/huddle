// Mutual events: who your person has actually been at an event with, even if they aren't friends on
// Huddle. Worked out from the events themselves every time, so it always follows the event's current
// privacy settings and guest list:
//
//   - Two members were together when both were there: hosts always are, a guest is when they were
//     checked in at the door (counts for more) or said yes to an event that happened. Anyone who
//     said no or was turned away doesn't count. Guests without an account never appear.
//   - Only people each could see on the event page count: a guest list of just numbers hides guests
//     from each other, "only guests" shows names only to people going.
//   - Either person can switch it off ("let people I've met at events see that we met"); off hides
//     it both ways.
//   - Huddle hands the agent only what anyone can already see on the person's public profile, plus
//     the shared events. Connecting still needs the other person's yes.
//   - It's information, said next to a person. Nothing here ranks, filters, approves or declines
//     anyone by whether they've met: no rule or setting reads it, so new faces are never worse off.
import { fail, type DB, type EventRec, type InboxItem, type User } from "./store.js";
import { guestOf, hostIds, isHost, myEvents, type PublicUrl } from "./events.js";
import { timeFor } from "./online.js";
import { areFriends, befriend, firstName, friendIds, iso, norm, queue, tzOf, userById } from "./social.js";
import { circleRoom } from "./guard.js";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** How often Huddle brings this up. Tests can lower them. */
export const MET_LIMITS = {
  /** People named in one nudge about one event. */
  namesPerNudge: 3,
  /** "You met…" nudges one person gets in a week, before and after events together. */
  nudgesPerWeek: 3,
  /** Connect requests one person can send people they met, per week. */
  asksPerWeek: 5,
  /** How long after an event the "who you met there" nudge still comes. */
  afterDays: 7,
  /** How far ahead an upcoming event gets a "you know them" heads-up. */
  aheadDays: 14,
};

export const metOn = (u: User) => u.metVisible !== false;

const endOf = (ev: EventRec) => (ev.endsAt ? +new Date(ev.endsAt) : +new Date(ev.startsAt) + 4 * HOUR);
/** It went ahead and it's over. */
export const happened = (ev: EventRec) => ev.status !== "cancelled" && ev.status !== "draft" && !ev.dateTbd && endOf(ev) < Date.now();

/** Was this member there? 2: host or checked in at the door. 1: said yes. 0: no. */
function presence(ev: EventRec, uid: string): 0 | 1 | 2 {
  if (isHost(ev, uid)) return 2;
  const g = guestOf(ev, uid);
  if (!g || g.status === "no" || g.status === "declined") return 0;
  if (g.checkedInAt) return 2;
  return g.status === "yes" ? 1 : 0;
}

/** Could the viewer see this person's name on the event page? The same rule the page and eventView use. */
export function onPageFor(ev: EventRec, viewerId: string, otherId: string) {
  if (isHost(ev, otherId) || isHost(ev, viewerId)) return true;
  const o = guestOf(ev, otherId);
  if (!o || !["yes", "maybe"].includes(o.status)) return false;
  if (ev.guestList === "all") return true;
  const mine = guestOf(ev, viewerId);
  return ev.guestList === "guests" && !!mine && ["yes", "maybe"].includes(mine.status);
}

export interface Shared {
  eventId: string;
  title: string;
  date: string;
  host: string;
  how: "both checked in" | "both went";
  /** "Aiko's birthday", from the viewer's side. */
  what: string;
  /** "Aiko's birthday in March". */
  label: string;
}

function naming(db: DB, viewer: User, ev: EventRec) {
  const host = userById(db, ev.hostId);
  const what = host.id === viewer.id ? `your ${ev.title}` : norm(ev.title).includes(norm(firstName(host))) ? ev.title : `${firstName(host)}'s ${ev.title}`;
  const tz = tzOf(viewer);
  const [m, y] = new Date(ev.startsAt).toLocaleDateString("en-US", { year: "numeric", month: "numeric", timeZone: tz }).split("/");
  const thisYear = new Date().toLocaleDateString("en-US", { year: "numeric", timeZone: tz });
  return { what, label: `${what} in ${MONTHS[+m - 1]}${y === thisYear ? "" : ` ${y}`}` };
}

/** Past events two members were both at and could see each other on, most recent first. */
export function sharedEvents(db: DB, a: User, b: User): Shared[] {
  if (a.id === b.id || !metOn(a) || !metOn(b)) return [];
  return db.events
    .filter(happened)
    .flatMap((ev) => {
      const pa = presence(ev, a.id), pb = presence(ev, b.id);
      if (!pa || !pb || !onPageFor(ev, a.id, b.id) || !onPageFor(ev, b.id, a.id)) return [];
      const s: Shared = { eventId: ev.id, title: ev.title, date: ev.startsAt.slice(0, 10), host: userById(db, ev.hostId).name, how: pa === 2 && pb === 2 ? "both checked in" : "both went", ...naming(db, a, ev) };
      return [s];
    })
    .sort((x, y) => y.date.localeCompare(x.date));
}

/** Everyone this person has been at an event with, by name. */
export function peopleMet(db: DB, me: User) {
  if (!metOn(me)) return [];
  const ids = new Set<string>();
  for (const ev of db.events)
    if (happened(ev) && presence(ev, me.id)) for (const uid of [...hostIds(ev), ...ev.invites.map((i) => i.userId)]) if (uid && uid !== me.id) ids.add(uid);
  return [...ids]
    .map((uid) => db.users.find((u) => u.id === uid))
    .filter((u): u is User => !!u)
    .map((u) => ({ user: u, events: sharedEvents(db, me, u) }))
    .filter((x) => x.events.length)
    .sort((x, y) => x.user.name.localeCompare(y.user.name));
}

/**
 * What Huddle hands the agent about someone its person met: what anyone can already see on their
 * public profile (name, @username, pronouns, bio, interests, their agent), and the shared events.
 * The agent does any further research with its own tools.
 */
export function seed(db: DB, me: User, u: User, events: Shared[]) {
  const friend = areFriends(db, me.id, u.id);
  return {
    name: u.name,
    firstName: firstName(u),
    username: `@${u.username}`,
    pronouns: u.pronouns,
    bio: u.bio,
    interests: u.interests,
    agent: u.agent.name,
    friend,
    metAt: events.map(({ eventId, title, date, host, how }) => ({ eventId, title, date, host, how })),
    say: events.length ? `You met ${firstName(u)} at ${events[0].label}${events.length > 1 ? ` (and ${events.length - 1} more time${events.length === 2 ? "" : "s"})` : ""}.` : undefined,
    ...(friend ? {} : { askWith: `people_known(action: "ask", who: "@${u.username}")` }),
  };
}

/** Find someone among the people this person has met. The same answer whether or not they exist. */
function resolveMet(db: DB, me: User, who: string) {
  const q = norm(who).replace(/^@/, "");
  const met = peopleMet(db, me);
  const hit = met.find((x) => x.user.id === who || x.user.username === q) ?? (() => {
    const named = met.filter((x) => norm(x.user.name) === q || norm(firstName(x.user)) === q || norm(x.user.name).startsWith(q));
    if (named.length > 1) fail(`More than one person you've met matches "${who}": ${named.map((x) => `${x.user.name} (@${x.user.username})`).join(", ")}. Say which.`);
    return named[0];
  })();
  return hit ?? fail(`Huddle doesn't have an event where you were with "${who}".`);
}

// ---------- the tool ----------

/** Who your person has met at events (not friends yet), one person, or who on an event they've met before. */
export function peopleKnown(db: DB, me: User, p: { who?: string; eventId?: string }) {
  if (!metOn(me)) return { off: true, note: "Your person switched off showing who they've met at events, so Huddle shows it neither way. profile_update metAtEvents: true turns it back on." };
  if (p.who) {
    const x = resolveMet(db, me, p.who);
    return { person: seed(db, me, x.user, x.events) };
  }
  if (p.eventId) {
    const ev = db.events.find((e) => e.id === p.eventId && (isHost(e, me.id) || guestOf(e, me.id))) ?? fail("No such event for you.");
    return { event: ev.title, people: onEvent(db, me, ev).map((x) => seed(db, me, x.user, x.events)) };
  }
  return { people: peopleMet(db, me).filter((x) => !areFriends(db, me.id, x.user.id)).slice(0, 30).map((x) => seed(db, me, x.user, x.events)) };
}

/** People on an event the viewer can see on its page and has been at an earlier event with. */
function onEvent(db: DB, me: User, ev: EventRec) {
  const host = isHost(ev, me.id);
  const there = [...hostIds(ev), ...ev.invites.filter((i) => i.userId && (["yes", "maybe"].includes(i.status) || (host && i.status === "pending"))).map((i) => i.userId!)];
  return [...new Set(there)]
    .filter((uid) => uid !== me.id && onPageFor(ev, me.id, uid))
    .map((uid) => userById(db, uid))
    .map((u) => ({ user: u, events: sharedEvents(db, me, u).filter((s) => s.eventId !== ev.id) }))
    .filter((x) => x.events.length);
}

// ---------- the briefing ----------

const names = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** "You know them from…" before an event, and "who you met there" after. Limited per event and per week. */
export function metNudges(db: DB, me: User, url: PublicUrl) {
  if (!metOn(me)) return;
  const t = Date.now();
  const mine = db.inbox.filter((x) => x.userId === me.id && x.key.startsWith("met:"));
  let budget = MET_LIMITS.nudgesPerWeek - mine.filter((x) => t - +new Date(x.at) < 7 * DAY).length;
  const peopleIn = (x: InboxItem) => ((x.data?.people as Array<{ username: string }> | undefined) ?? []).map((p) => p.username);

  // Coming up: people on the plan your person has been at an event with, who aren't friends.
  for (const ev of myEvents(db, me)) {
    if (budget <= 0) return;
    const start = +new Date(ev.startsAt);
    if (ev.status === "draft" || ev.dateTbd || start < t || start - t > MET_LIMITS.aheadDays * DAY) continue;
    if (!isHost(ev, me.id) && !["pending", "yes", "maybe"].includes(guestOf(ev, me.id)?.status ?? "")) continue;
    const key = `met:soon:${ev.id}`;
    if (mine.some((x) => x.key === key)) continue;
    const known = onEvent(db, me, ev).filter((x) => !areFriends(db, me.id, x.user.id)).slice(0, MET_LIMITS.namesPerNudge);
    if (!known.length) continue;
    const people = known.map((x) => seed(db, me, x.user, x.events));
    const one = known[0];
    queue(db, {
      userId: me.id,
      key,
      kind: "nudge",
      urgent: false,
      title: `People you've met are on ${ev.title}`,
      text: known.map((x) => `${x.user.name}: ${x.events[0].label}`).join("; "),
      say:
        known.length === 1
          ? `${one.user.name} is on ${ev.title} (${timeFor(ev, ev.startsAt, me)}) too. You met at ${one.events[0].label}.`
          : `On ${ev.title} (${timeFor(ev, ev.startsAt, me)}) you'll see people you've met: ${names(known.map((x) => `${x.user.name} (${x.events[0].label})`))}.`,
      eventId: ev.id,
      data: { people, page: url(`/e/${ev.id}`) },
    });
    budget--;
  }

  // Just happened: who your person was with that they aren't connected with yet.
  const recent = new Set(mine.filter((x) => t - +new Date(x.at) < 30 * DAY).flatMap(peopleIn));
  for (const ev of db.events) {
    if (budget <= 0) return;
    if (!happened(ev) || t - endOf(ev) > MET_LIMITS.afterDays * DAY || !presence(ev, me.id)) continue;
    const key = `met:after:${ev.id}`;
    if (mine.some((x) => x.key === key)) continue;
    const there = [...hostIds(ev), ...ev.invites.map((i) => i.userId)].filter((u): u is string => !!u && u !== me.id);
    const met = [...new Set(there)]
      .map((uid) => userById(db, uid))
      .filter((u) => !areFriends(db, me.id, u.id) && !asked(db, me, u) && !recent.has(`@${u.username}`))
      .map((u) => ({ user: u, events: sharedEvents(db, me, u) }))
      .filter((x) => x.events.some((s) => s.eventId === ev.id))
      .slice(0, MET_LIMITS.namesPerNudge);
    if (!met.length) continue;
    const here = (x: { events: Shared[] }) => [x.events.find((s) => s.eventId === ev.id)!, ...x.events.filter((s) => s.eventId !== ev.id)];
    const people = met.map((x) => seed(db, me, x.user, here(x)));
    queue(db, {
      userId: me.id,
      key,
      kind: "nudge",
      urgent: false,
      title: `You met people at ${ev.title}`,
      text: `${names(met.map((x) => x.user.name))} ${met.length === 1 ? "isn't" : "aren't"} on your Huddle yet.`,
      say: `At ${here(met[0])[0].what} you were with ${names(met.map((x) => x.user.name))}, who ${met.length === 1 ? "isn't" : "aren't"} on your Huddle yet. Want me to ask if ${met.length === 1 ? `${firstName(met[0].user)} would` : "they'd"} like to connect?`,
      eventId: ev.id,
      data: { people },
    });
    budget--;
  }
}

// ---------- connecting ----------

const askKey = (from: User) => `metask:${from.id}`;
const asked = (db: DB, me: User, them: User) => db.inbox.some((x) => (x.userId === them.id && x.key === askKey(me)) || (x.userId === me.id && x.key === askKey(them)));

/** Ask someone your person met whether they'd like to connect. Nothing happens until they say yes. */
export function askToConnect(db: DB, me: User, who: string) {
  const x = resolveMet(db, me, who);
  const them = x.user;
  if (areFriends(db, me.id, them.id)) fail(`You and ${them.name} are already friends.`);
  const theirs = db.inbox.find((i) => i.userId === me.id && i.key === askKey(them) && !i.ackAt);
  if (theirs) fail(`${them.name} already asked to connect with you. Say yes with people_known(action: "accept", who: "@${them.username}").`);
  if (db.inbox.some((i) => i.userId === them.id && i.key === askKey(me))) fail(`You already asked ${them.name}. It's up to them now.`);
  const week = db.inbox.filter((i) => i.fromId === me.id && i.key.startsWith("metask:") && Date.now() - +new Date(i.at) < 7 * DAY).length;
  if (week >= MET_LIMITS.asksPerWeek) fail(`That's ${week} connect requests this week, the most for now. Try again in a few days.`);
  circleRoom(db, me, friendIds(db, me.id).length);
  const theirSide = sharedEvents(db, them, me);
  queue(db, {
    userId: them.id,
    key: askKey(me),
    kind: "request",
    urgent: false,
    title: `${me.name} wants to connect`,
    text: `You met at ${theirSide[0].label}.`,
    say: `${me.name} (@${me.username}), who you met at ${theirSide[0].label}, would like to connect on Huddle. Want to?`,
    fromId: me.id,
    data: { person: seed(db, them, me, theirSide), acceptWith: `people_known(action: "accept", who: "@${me.username}")`, declineWith: `people_known(action: "decline", who: "@${me.username}")` },
  });
  return them;
}

/** Answer a connect request. Yes makes you friends (within the beta circle cap); no is quiet. */
export function answerConnect(db: DB, me: User, who: string, yes: boolean) {
  const q = norm(who).replace(/^@/, "");
  const reqs = db.inbox.filter((x) => x.userId === me.id && x.key.startsWith("metask:") && x.fromId);
  const hit = reqs
    .map((x) => ({ x, from: userById(db, x.fromId!) }))
    .filter(({ from }) => from.id === who || from.username === q || norm(from.name) === q || norm(firstName(from)) === q);
  if (hit.length > 1) fail(`More than one request matches "${who}". Use their @username.`);
  const r = hit[0] ?? fail(`There's no connect request from "${who}".`);
  r.x.ackAt ??= iso();
  if (!yes) return { from: r.from, connected: false };
  if (areFriends(db, me.id, r.from.id)) return { from: r.from, connected: true };
  befriend(db, me, r.from, "met");
  return { from: r.from, connected: true };
}
