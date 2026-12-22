// Events. The host's agent plans one, Huddle picks who to ask, invites go out in waves, friends'
// agents answer, and a no (or silence) frees the spot for the next person on the list until the
// headcount is there. Every event also has a page (like Partiful/Luma): anyone with the link can
// RSVP (unless it's invite-only), with +1s, questions, a capacity and waitlist, and the host's
// approval if they want it. Huddle never books or pays for anything: it hands the host's agent a
// booking checklist to do with its own apps, and the agent asks its human first.
import { randomBytes } from "node:crypto";
import { fail, id, secret, THEMES, type Booking, type ChipIn, type DB, type EventRec, type Invite, type Pin, type Post, type RSVP, type Theme, type User } from "./store.js";
import { areFriends, DAYS, friendsNamed, isGroupWord, dayIdx, DEFAULT_TZ, findFriend, firstName, friendship, friendIds, iso, norm, queue, suggest, tzOf, userById } from "./social.js";
import { LIMITS, safeUrl } from "./guard.js";
import { checkInvites, askedCount, inviteRoom, isIn, isPremium, money, owes, paidSale, refundAll, setLook, setTickets, ticketsView } from "./premium.js";
import { cardSay, isNewFace, requestCard, requestSummary } from "./requests.js";
import { gettingThere, keepPin, leaveBy } from "./maps.js";
import { songsView, sweepLucky } from "./fun.js";
import { callLabel, callView, makeCall, openWhere, resolveDecider, sweepWhere, syncCallBooking, tally, timeFor, wherePoll, type CallInput, type WhereInput } from "./online.js";

const HOUR = 3_600_000;
export type PublicUrl = (path: string) => string;

// ---------- what kind of plan is this ----------

const KINDS: Array<{ kind: string; words: string[]; emoji: string }> = [
  { kind: "food", emoji: "🍜", words: ["dinner", "brunch", "lunch", "breakfast", "restaurant", "sushi", "tacos", "pizza", "ramen", "food", "eat", "bbq", "dim sum"] },
  { kind: "drinks", emoji: "🍸", words: ["drinks", "bar", "beer", "wine", "cocktail", "happy hour", "pub", "brewery"] },
  { kind: "tickets", emoji: "🎟️", words: ["concert", "show", "movie", "film", "game", "comedy", "museum", "gig", "theater", "theatre", "festival", "match"] },
  { kind: "activity", emoji: "🎳", words: ["bowling", "climbing", "bouldering", "karaoke", "golf", "escape room", "pickleball", "tennis", "skating", "arcade", "trivia", "yoga", "pottery", "paddle"] },
  { kind: "outdoors", emoji: "🌲", words: ["hike", "hiking", "beach", "picnic", "park", "camping", "bike", "ride", "run", "walk", "surf", "swim"] },
  { kind: "home", emoji: "🏠", words: ["party", "game night", "potluck", "dinner party", "house", "my place", "bbq at", "movie night", "watch party", "board games", "birthday"] },
];

export function kindOf(text: string) {
  const t = norm(text);
  // "dinner party" and "movie night" are at home, so the longest match wins.
  let best: { kind: string; emoji: string; len: number } | undefined;
  for (const k of KINDS) for (const w of k.words) if (t.includes(w) && (!best || w.length > best.len)) best = { kind: k.kind, emoji: k.emoji, len: w.length };
  return best ?? { kind: "hangout", emoji: "✨", len: 0 };
}

/** Tags for matching friends: words from the idea that someone in your circle is into, plus the kind. */
export function inferTags(db: DB, idea: string, given: string[] = []) {
  const t = norm(idea);
  const vocab = new Set<string>();
  for (const u of db.users) for (const i of u.interests) vocab.add(norm(i));
  const hits = [...vocab].filter((v) => v.length > 2 && t.includes(v));
  for (const k of KINDS) for (const w of k.words) if (t.includes(w)) hits.push(w);
  return [...new Set([...given.map(norm), ...hits])].slice(0, 8);
}

function titleFrom(idea: string) {
  const s = idea.trim().replace(/[.!]+$/, "");
  const short = s.length > 48 ? s.slice(0, 45).replace(/\s+\S*$/, "") + "…" : s;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

function bookingsFor(kind: string, n: number, ev: { area?: string; startsAt: string; tz: string; place?: { name: string } }): Booking[] {
  const at = new Date(ev.startsAt).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit", timeZone: ev.tz });
  const where = ev.place?.name ?? (ev.area ? `somewhere in ${ev.area}` : "a spot that suits everyone");
  const b = (what: string, when: Booking["when"], needsApproval: boolean): Booking => ({ id: id("bk"), what, when, needsApproval, status: "todo" });
  const list: Booking[] = [b(`Block ${at} on your calendar`, "now", false)];
  switch (kind) {
    case "food":
      list.push(b(`Find ${ev.place ? ev.place.name : "a place"} that takes groups and hold a table if they allow holds`, "now", false));
      list.push(b(`Book a table for the final headcount at ${where}, ${at}`, "after_rsvps", true));
      break;
    case "drinks":
      list.push(b(`Pick a bar with room for a group at ${where}`, "now", false));
      list.push(b(`Reserve a corner or table if the group is over 6`, "after_rsvps", true));
      break;
    case "tickets":
      list.push(b(`Check tickets and prices for ${at}`, "now", false));
      list.push(b(`Buy tickets for everyone who said yes (ask each to pay you back)`, "after_rsvps", true));
      break;
    case "activity":
      list.push(b(`Check availability at ${where} for ${at}`, "now", false));
      list.push(b(`Reserve for the final headcount (lane, court, room or class)`, "after_rsvps", true));
      break;
    case "outdoors":
      list.push(b(`Pick the spot and check the weather for ${at}`, "now", false));
      list.push(b(`Sort out rides for everyone going`, "after_rsvps", false));
      break;
    case "home":
      list.push(b(`Make a shopping list for ${n + 1} people`, "after_rsvps", false));
      list.push(b(`Order or pick up food and drinks`, "after_rsvps", true));
      break;
    default:
      if (!ev.place) list.push(b(`Pick the place: ${where}`, "now", false));
  }
  return list;
}

// ---------- people on an event ----------

export const isHost = (ev: EventRec, uid?: string) => !!uid && (ev.hostId === uid || ev.cohosts.includes(uid));
export const hostIds = (ev: EventRec) => [ev.hostId, ...ev.cohosts];
export const actorOf = (g: Invite) => (g.userId ? `u:${g.userId}` : `g:${g.id}`);
export const guestName = (db: DB, g: Invite) => (g.userId ? (db.users.find((u) => u.id === g.userId)?.name ?? "Someone") : (g.name ?? "Guest"));
export const guestOf = (ev: EventRec, uid: string) => ev.invites.find((i) => i.userId === uid);
/** No headcount limit was set, and people can come from outside the invite list. */
const openCap = (ev: EventRec) => ev.capacity === undefined && (!!ev.tagAlong || !!ev.alsoSend?.length);
export const capOf = (ev: EventRec) => ev.capacity ?? (openCap(ev) ? 500 : ev.target);
/** Spots taken by yeses, counting +1s. */
export const heads = (ev: EventRec, except?: Invite) => ev.invites.filter((i) => i.status === "yes" && i !== except).reduce((n, i) => n + 1 + i.plusOnes, 0);

/** heads, plus spots kept for people who are paying for their ticket. What's left is what someone new can take. */
export const taken = (ev: EventRec, except?: Invite) =>
  heads(ev, except) + ev.invites.filter((i) => i.status === "unpaid" && i !== except && i.holdUntil && +new Date(i.holdUntil) > Date.now()).reduce((n, i) => n + 1 + i.plusOnes, 0);

export function counts(ev: EventRec) {
  const c = { yes: 0, maybe: 0, no: 0, pending: 0, expired: 0, requested: 0, waitlist: 0, declined: 0, unpaid: 0 } as Record<RSVP, number>;
  for (const i of ev.invites) c[i.status]++;
  return { ...c, heads: heads(ev), cap: capOf(ev), left: Math.max(capOf(ev) - taken(ev), 0) };
}

/** Can this member open the page and RSVP without an invite? */
export function canSelfJoin(db: DB, ev: EventRec, u: User) {
  if (isHost(ev, u.id) || guestOf(ev, u.id)) return true;
  if (ev.visibility === "link") return true;
  if (ev.visibility === "friends") return hostIds(ev).some((h) => areFriends(db, h, u.id));
  return false;
}

// ---------- plan ----------

export interface Settings {
  /** What the host can spend, by line. */
  budget?: { for: string; amount: number }[];
  /** Other channels the host's agent sends the invite on. */
  alsoSend?: string[];
  title?: string;
  description?: string;
  emoji?: string;
  theme?: Theme;
  area?: string;
  place?: { name: string; address?: string; url?: string; pin?: Pin };
  /** Old switch: true = address only to people going (placeShown "name"), false = everyone ("all"). */
  hideAddress?: boolean;
  placeShown?: EventRec["placeShown"];
  linkShown?: EventRec["linkShown"];
  /** The agent-facing version: who sees the guest list, the place and the join link. */
  privacy?: Privacy;
  budgetPerPerson?: number;
  guests?: number;
  capacity?: number | null;
  waitlist?: boolean;
  approval?: boolean;
  maxPlusOnes?: number;
  visibility?: EventRec["visibility"];
  guestList?: EventRec["guestList"];
  questions?: string[];
  chipIn?: ChipIn | null;
  /** Premium: what a ticket costs, in whole units of the host's currency. null or 0: free. */
  ticketPrice?: number | null;
  /** Premium: the host's own colour (#rrggbb) and words on the invitation. */
  invitation?: { color?: string; words?: string } | null;
  playlist?: string;
  link?: string;
  dressCode?: string;
  cohosts?: string[];
  /** Online or hybrid: the call or stream. null takes it off. */
  online?: CallInput | null;
  /** "I'm going anyway, tag along": all the host's friends hear about it, no RSVP pressure. Opens it to friends. */
  tagAlong?: boolean;
  /** Spots held for new faces on approval plans; null goes back to the default. */
  newFaces?: number | null;
  /** The day before, Huddle draws someone going as co-host of the night. */
  luckyCohost?: boolean;
  /** The place has to be booked or hired (a hall, a private room, a party package): invites wait until it's booked. */
  bookVenue?: boolean;
  /** The playlist's vibe in words ("classical", "90s hip hop"). */
  music?: string;
}

export interface Privacy {
  guests?: "everyone" | "going" | "nobody";
  place?: "everyone" | "name" | "going";
  link?: "everyone" | "going";
}
const GUESTS = { everyone: "all", going: "guests", nobody: "count" } as const;
const PLACE = { everyone: "all", name: "name", going: "going" } as const;
const LINK = { everyone: "all", going: "going" } as const;
/** The event's privacy in the words agents use. */
export const privacyOf = (ev: EventRec): Required<Privacy> => ({
  guests: ev.guestList === "all" ? "everyone" : ev.guestList === "guests" ? "going" : "nobody",
  place: ev.placeShown === "all" ? "everyone" : ev.placeShown,
  link: ev.linkShown === "all" ? "everyone" : "going",
});
/** Open plans (tag-along, friends, anyone with the link) show everything; private ones keep it to people going. */
const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const isOpen = (ev: EventRec) => !!ev.tagAlong || ev.visibility !== "invite";

/** The venue booking that has to be done before anyone's invited, if the plan needs one. */
export const venueBooking = (ev: EventRec) => ev.bookings.find((b) => b.when === "before_invites" && b.status !== "skipped");
/** True while the venue still has to be booked: no invites, no heads-ups, no link RSVPs. */
export const venuePending = (ev: EventRec) => !!ev.bookVenue && venueBooking(ev)?.status !== "booked";

const VENUE = /\b(venue|hall|room|space|hire)\b/i;

/** Each budget line gets something to book, so the host's agent knows what the money is for. */
function budgetBookings(ev: EventRec) {
  for (const b of ev.budget ?? []) {
    if (VENUE.test(b.for)) {
      const v = venueBooking(ev);
      if (v) v.budget ??= b.for;
    } else if (!ev.bookings.some((x) => x.budget && norm(x.budget) === norm(b.for)))
      ev.bookings.push({ id: id("bk"), what: `Sort ${b.for}, up to $${b.amount.toLocaleString("en-US")}`, when: "after_rsvps", needsApproval: true, status: "todo", budget: b.for });
  }
}

/** Where the money stands, for the hosts. */
export function budgetView(ev: EventRec) {
  if (!ev.budget) return undefined;
  const booked = ev.bookings.filter((b) => b.status === "booked" && b.cost);
  const sum = (l: Booking[]) => l.reduce((n, b) => n + b.cost!, 0);
  const total = ev.budget.reduce((n, b) => n + b.amount, 0);
  return {
    total, spent: sum(booked), left: total - sum(booked),
    lines: ev.budget.map((b) => ((spent) => ({ for: b.for, amount: b.amount, spent, left: b.amount - spent }))(sum(booked.filter((x) => x.budget && norm(x.budget) === norm(b.for))))),
  };
}

/** The invite, written out for the host's agent to send with its own email, Slack or messaging tools. */
export function alsoSendView(ev: EventRec, url: PublicUrl) {
  if (!ev.alsoSend) return undefined;
  const ready = ev.status !== "draft" && ev.status !== "cancelled" && !venuePending(ev);
  return {
    channels: ev.alsoSend.map((x) => ({ via: x.via, status: x.sentAt ? "sent" : ready ? "send it now" : "after the Huddle invites go out" })),
    ...(ready ? { subject: `You're invited: ${ev.title}`, message: `You're invited to ${ev.title}! ${whenWhere(ev, undefined, ev.placeShown === "going")}.${ev.description ? `\n\n${ev.description}` : ""}\n\nRSVP here, no account needed: ${url(`/e/${ev.id}`)}\nOn Huddle already? Your agent has the invite, so answer there.` } : {}),
  };
}

/** Keeps one venue booking for the current place; a new place needs booking again. */
function needVenueBooking(ev: EventRec) {
  const cur = venueBooking(ev);
  if (!ev.bookVenue) {
    if (cur && cur.status === "todo") cur.status = "skipped";
    return;
  }
  const where = ev.place?.name ?? (ev.placeTbd ? "the place, once it's picked" : ev.area ? `a venue in ${ev.area}` : "a venue");
  const at = new Date(ev.startsAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: ev.tz });
  const what = `Book ${where} for ${at}, before anyone's invited`;
  if (cur?.what === what) return;
  if (cur && cur.status === "booked" && cur.what.startsWith(`Book ${where} `)) return;
  if (cur) cur.status = "skipped", cur.note = "The plan changed; book the new one.";
  ev.bookings.unshift({ id: id("bk"), what, when: "before_invites", needsApproval: true, status: "todo" });
}

const ANY_LINK = ["place", "tickets", "music", "call", "social"] as const;
const handle = (s?: string) => s?.trim().replace(/^[@$]/, "").replace(/[^\w.-]/g, "").slice(0, 40) || undefined;

/** Settings shared by event_plan, event_update and the web form. */
function applySettings(db: DB, me: User, ev: EventRec, p: Settings) {
  if (p.title) ev.title = p.title.trim().slice(0, 80);
  if (p.description !== undefined) ev.description = p.description.trim().slice(0, 2000) || undefined;
  if (p.emoji !== undefined) ev.emoji = [...p.emoji.trim()].slice(0, 2).join("") || undefined;
  if (p.theme) ev.theme = THEMES.includes(p.theme) ? p.theme : fail(`Themes: ${THEMES.join(", ")}.`);
  if (p.area !== undefined) ev.area = p.area.trim().slice(0, 80) || undefined;
  if (p.place) ev.place = p.place.name.trim() ? { name: p.place.name.trim().slice(0, 80), address: p.place.address?.trim().slice(0, 160) || undefined, url: safeUrl(p.place.url, ["place"], "place link"), pin: keepPin(p.place.pin) } : undefined;
  if (p.hideAddress !== undefined) ev.placeShown = p.hideAddress ? "name" : "all";
  if (p.placeShown) ev.placeShown = p.placeShown;
  if (p.linkShown) ev.linkShown = p.linkShown;
  if (p.budgetPerPerson !== undefined) ev.budgetPerPerson = p.budgetPerPerson || undefined;
  if (p.guests !== undefined) ev.target = Math.min(Math.max(Math.round(p.guests), 1), 500);
  if (p.capacity !== undefined) ev.capacity = p.capacity === null ? undefined : Math.min(Math.max(Math.round(p.capacity), 1), 2000);
  if (p.waitlist !== undefined) ev.waitlist = p.waitlist;
  if (p.approval !== undefined) ev.approval = p.approval;
  if (p.maxPlusOnes !== undefined) ev.maxPlusOnes = Math.min(Math.max(Math.round(p.maxPlusOnes), 0), 5);
  if (p.visibility) ev.visibility = p.visibility;
  if (p.tagAlong !== undefined) ev.tagAlong = p.tagAlong || undefined;
  if (p.luckyCohost !== undefined) ev.luckyCohost = p.luckyCohost || undefined;
  if (p.music !== undefined) ev.music = p.music.trim().slice(0, 80) || undefined;
  if (p.bookVenue !== undefined) ev.bookVenue = p.bookVenue || undefined;
  if (p.budget) {
    const lines = p.budget.map((b) => ({ for: b.for.trim().slice(0, 40), amount: Math.max(b.amount, 0) })).filter((b) => b.for);
    ev.budget = lines.length ? lines : undefined;
    // Money set aside for a venue means there's one to book, and that comes before the invites.
    if (ev.status === "draft" && p.bookVenue === undefined && lines.some((b) => VENUE.test(b.for))) ev.bookVenue = true;
  }
  if (p.alsoSend) {
    if (p.visibility === "invite") fail("People reached by email or Slack answer on the page link, so this one needs visibility 'link'.");
    const vias = [...new Set(p.alsoSend.map((v) => v.trim().toLowerCase().slice(0, 20)).filter(Boolean))].slice(0, 5);
    ev.alsoSend = vias.length ? vias.map((via) => ({ via, sentAt: ev.alsoSend?.find((x) => x.via === via)?.sentAt })) : undefined;
    if (vias.length && ev.visibility === "invite") ev.visibility = "link";
  }
  needVenueBooking(ev);
  if (p.newFaces !== undefined) ev.newFaces = p.newFaces === null ? undefined : Math.min(Math.max(Math.round(p.newFaces), 0), 500);
  // Friends can only tag along on a plan that's open to them.
  if (ev.tagAlong && ev.visibility === "invite") ev.visibility = "friends";
  if (p.guestList) ev.guestList = p.guestList;
  if (p.privacy?.guests) ev.guestList = GUESTS[p.privacy.guests];
  if (p.privacy?.place) ev.placeShown = PLACE[p.privacy.place];
  if (p.privacy?.link) ev.linkShown = LINK[p.privacy.link];
  if (p.questions) {
    const keep = new Map(ev.questions.map((q) => [norm(q.q), q]));
    ev.questions = p.questions
      .map((q) => q.trim())
      .filter(Boolean)
      .slice(0, 6)
      .map((q) => {
        const required = q.endsWith("*");
        const text = q.replace(/\*$/, "").trim().slice(0, 140);
        return { id: keep.get(norm(text))?.id ?? id("q"), q: text, required };
      });
  }
  if (p.chipIn !== undefined)
    ev.chipIn = p.chipIn === null ? undefined : { amount: p.chipIn.amount || undefined, note: p.chipIn.note?.trim().slice(0, 140) || undefined, venmo: handle(p.chipIn.venmo), cashapp: handle(p.chipIn.cashapp), paypal: handle(p.chipIn.paypal) };
  if (ev.chipIn && !ev.chipIn.venmo && !ev.chipIn.cashapp && !ev.chipIn.paypal && !ev.chipIn.amount) ev.chipIn = undefined;
  if (p.ticketPrice !== undefined) setTickets(db, ev, p.ticketPrice);
  if (p.invitation !== undefined) setLook(db, ev, p.invitation);
  if (p.playlist !== undefined) ev.links.playlist = p.playlist ? safeUrl(p.playlist, ["music"], "playlist") : undefined;
  if (p.link !== undefined) ev.links.other = p.link ? safeUrl(p.link, [...ANY_LINK]) : undefined;
  if (p.online !== undefined) ev.call = makeCall(me, p.online, ev.call);
  if (p.dressCode !== undefined) ev.dressCode = p.dressCode.trim().slice(0, 80) || undefined;
  if (p.cohosts) {
    if (ev.hostId !== me.id) fail("Only the main host can change co-hosts.");
    ev.cohosts = [...new Set(p.cohosts.map((w) => findFriend(db, me, w).id))].slice(0, 5);
    for (const c of ev.cohosts) {
      ev.shortlist = ev.shortlist.filter((x) => x !== c);
      ev.invites = ev.invites.filter((i) => i.userId !== c);
    }
  }
}

export interface PlanInput extends Settings {
  idea: string;
  startsAt?: string;
  endsAt?: string;
  tags?: string[];
  with?: string[]; // friends the host definitely wants
  rsvpBy?: string;
  /** Ask guests to vote on a date instead of fixing one: ISO start times. */
  dateOptions?: string[];
  /** "Run it back": copy the settings, place and guest list of an earlier event. */
  copyFrom?: string;
  /** Their own words were already "invite them": plan it and send it, to exactly the people named. */
  send?: boolean;
  /** Don't fix the place: everyone pitches where to go and votes (or the host or a friend picks). */
  placeTbd?: WhereInput;
}

const readDate = (s: string) => {
  const d = new Date(s);
  return isNaN(+d) ? fail(`"${s}" isn't a date and time I can read. Use ISO, like 2026-12-19T19:00:00-08:00.`) : d;
};

export function planEvent(db: DB, me: User, p: PlanInput) {
  const src = p.copyFrom ? (db.events.find((e) => e.id === p.copyFrom && isHost(e, me.id)) ?? fail("You can only copy an event you hosted.")) : undefined;
  const options = (p.dateOptions ?? []).map(readDate).sort((a, b) => +a - +b);
  if (options.length === 1) fail("A date poll needs at least two options.");
  const start = p.startsAt ? readDate(p.startsAt) : (options[0] ?? fail("When is it? Give startsAt, or dateOptions to let guests vote."));
  if (+start < Date.now() || options.some((o) => +o < Date.now())) fail("That time is in the past.");
  if (p.send) {
    if (!p.with?.length && !p.alsoSend?.length && !src && !p.tagAlong) fail("Who's it for? Give `with` (names, 'all my friends', 'my team') to send it, or leave out `send` to get suggestions first.");
    if (!p.place && !p.placeTbd && !p.online && !src?.place && !src?.call && !(p.bookVenue || p.budget)) fail("Where is it? Pick a place with your own maps tools (`friends` has everyone's tastes and areas) and pass it, or use placeTbd to let them pitch.");
    const twin = db.events.find((e) => e.hostId === me.id && e.status !== "cancelled" && e.startsAt === start.toISOString() && norm(e.title) === norm(p.title ?? "") && Date.now() - +new Date(e.createdAt) < 10 * 60_000);
    if (twin) fail(`That's already planned (${twin.id}). Change it with event_update.`);
  }
  if ((p.send || p.budget) && !p.title?.trim() && !src) fail("Give it a short title: guests see that, not what your person said to you.");
  // Guests see the idea as the agenda, so a request written to the agent (or one with a budget in it) isn't kept.
  const idea = p.send || p.budget ? p.title?.trim() || src?.title || "" : p.idea || src?.idea || p.title || "";
  const tags = inferTags(db, `${p.idea} ${idea} ${p.title ?? ""}`, p.tags ?? src?.tags);
  const tagAlong = p.tagAlong ?? src?.tagAlong ?? false;
  const again = src ? src.invites.filter((i) => i.status === "yes" && i.userId && areFriends(db, me.id, i.userId)).map((i) => i.userId!) : [];
  const decider = p.placeTbd ? resolveDecider(db, me, p.placeTbd.decide) : undefined;
  const must = [...new Set([...friendsNamed(db, me, p.with ?? []), ...again, ...(decider && !["vote", "host", "random", "straws"].includes(decider) ? [decider] : [])])];
  // "Invite my close friends" / "all my friends": exactly that group, no backfill from suggestions (unless a number was given).
  // Sending right away: exactly the people named, never someone Huddle suggested.
  const group = p.send || (!p.guests && (p.with ?? []).some(isGroupWord));
  // Tag-along: only the friends named get a proper invite; everyone else gets a heads-up instead.
  const target = tagAlong || group ? Math.max(must.length, 1) : Math.min(Math.max(Math.round(p.guests ?? src?.target ?? 4), 1), 500);
  const tz = tzOf(me);
  const ranked = tagAlong || group ? [] : suggest(db, me, { tags, day: dayIdx(start, tz), budget: p.budgetPerPerson, exclude: must }).filter((s) => s.score > -5);
  const shortlist = [...must, ...ranked.map((s) => s.id)].slice(0, Math.max(target * 3, target + 4, must.length));
  const lead = +start - Date.now();
  // Tag-along: people can decide right up to the start.
  const rsvpBy = p.rsvpBy ? readDate(p.rsvpBy) : tagAlong ? start : p.send && !p.budget && !p.bookVenue ? new Date(+start - Math.min(2 * HOUR, lead / 4)) /* nobody to backfill with, so no need to close early */ : new Date(+start - Math.min(24 * HOUR, lead / 2));
  const k = kindOf(`${p.idea} ${idea} ${p.title ?? ""}`);
  const ev: EventRec = {
    id: id("ev"),
    hostId: me.id,
    cohosts: [],
    title: (p.title?.trim() || src?.title || titleFrom(idea)).slice(0, 80),
    idea: idea.slice(0, 500),
    description: src?.description,
    emoji: src?.emoji ?? k.emoji,
    theme: src?.theme ?? THEMES[Math.floor(Math.random() * THEMES.length)],
    tags,
    tz,
    startsAt: start.toISOString(),
    endsAt: p.endsAt ? readDate(p.endsAt).toISOString() : undefined,
    dateTbd: options.length > 1 || undefined,
    area: src?.area,
    place: p.placeTbd ? undefined : src?.place,
    call: src?.call ? { ...src.call, url: src.call.source === "huddle" ? undefined : src.call.url } : undefined,
    placeShown: src?.placeShown ?? "name",
    linkShown: src?.linkShown ?? "going",
    budgetPerPerson: src?.budgetPerPerson,
    target,
    capacity: src?.capacity,
    waitlist: src?.waitlist ?? true,
    approval: src?.approval ?? false,
    maxPlusOnes: src?.maxPlusOnes ?? 0,
    // Beta: plans are private to the people invited unless the host opens them up.
    visibility: src?.visibility ?? "invite",
    guestList: src?.guestList ?? "all",
    questions: structuredClone(src?.questions ?? []),
    chipIn: structuredClone(src?.chipIn),
    look: structuredClone(src?.look),
    links: structuredClone(src?.links ?? {}),
    dressCode: src?.dressCode,
    rsvpBy: rsvpBy.toISOString(),
    status: "draft",
    shortlist,
    steps: [],
    bookings: [],
    invites: [],
    posts: [],
    polls: [],
    bring: (src?.bring ?? []).map((b) => ({ id: id("br"), what: b.what })),
    photos: [],
    reminded: [],
    createdAt: iso(),
    updatedAt: iso(),
  };
  if (src?.call?.source === "huddle") ev.call = makeCall(me, { platform: src.call.platform, how: src.call.how });
  // Run it back: still ticketed if the host can still sell tickets.
  if (p.ticketPrice === undefined && src?.tickets && isPremium(db, me) && me.payouts?.ready) p = { ...p, ticketPrice: src.tickets.price / 100 };
  applySettings(db, me, ev, { ...p, title: undefined, guests: p.send ? undefined : p.guests, capacity: p.capacity ?? (p.send ? p.guests : undefined) });
  // Privacy defaults follow how open the plan is, unless the host (or the plan copied) said otherwise.
  const said = { guests: !!(p.privacy?.guests || p.guestList), place: !!(p.privacy?.place || p.placeShown || p.hideAddress !== undefined), link: !!(p.privacy?.link || p.linkShown) };
  if (!src) {
    // Open only so an email or Slack link works: the guest list and address still wait for a yes.
    const open = isOpen(ev) && !(ev.alsoSend && !p.visibility && !ev.tagAlong);
    if (!said.guests) ev.guestList = open ? "all" : "guests";
    if (!said.place) ev.placeShown = open ? "all" : "name";
    if (!said.link) ev.linkShown = open ? "all" : "going";
  }
  // Just the host and one other person, with no address to guard: nothing to ask.
  const twoOfUs = target === 1 && !ev.place?.address;
  const askPrivacy = !src && !isOpen(ev) && !twoOfUs && !(said.guests && said.place && (said.link || !ev.call))
    ? `It's private. Should ${andList([!said.guests && "who's coming", !said.place && "where it is", !said.link && ev.call && "the join link"].filter((x): x is string => !!x))} show to everyone invited, or only to people who say yes? (For now: only people going see the guest list${ev.call ? " and link" : ""}, and invitees see the place but not the address.)`
    : undefined;
  ev.bookings = ev.call && !ev.place && !ev.area && !p.placeTbd ? [] : ev.budget ? bookingsFor("budget", target, ev).slice(0, 1) : bookingsFor(k.kind, target, ev);
  needVenueBooking(ev);
  budgetBookings(ev);
  if (p.placeTbd) openWhere(db, ev, me, p.placeTbd);
  if (options.length > 1)
    ev.polls.push({
      id: id("pl"),
      q: "Which date works?",
      kind: "date",
      multi: true,
      options: options.map((d) => ({ id: id("op"), label: fmt(d.toISOString(), tz), at: d.toISOString() })),
      votes: {},
      by: `u:${me.id}`,
      at: iso(),
    });
  const first = shortlist.slice(0, target).map((x) => firstName(userById(db, x)));
  ev.steps = ev.tagAlong ? [
    `When you send it (event_invite), all ${friendIds(db, me.id).length} of your friends get a heads-up; nobody has to answer. Whoever's in shows up on the page and you hear about it.`,
    ...(must.length ? [`${first.join(", ")} also get${must.length === 1 ? "s" : ""} a proper invite.`] : []),
    ...(ev.call && !ev.call.url ? [`Make the ${callLabel(ev.call)} link with your own tools and save it with event_update online.url.`] : []),
  ] : [
    `Invite ${target} ${target === 1 ? "person" : "people"} first: ${first.join(", ") || "(add friends first, or share the page link)"}.`,
    shortlist.length > target ? `If someone says no or doesn't answer, the next on the list gets asked: ${shortlist.slice(target, target + 4).map((x) => firstName(userById(db, x))).join(", ")}.` : "There's no one left on the list to backfill with; share the page link for more.",
    ev.dateTbd ? "Guests vote on the date; pick one with event_poll once the votes are in." : `RSVPs close ${fmt(ev.rsvpBy, ev.tz)}.`,
    ...(ev.placeTbd ? ["Where is open: guests' agents pitch spots and vote with event_pitch. Check the tally (events) and settle it with event_pitch pick, unless the vote decides."] : []),
    ...(ev.call && !ev.call.url
      ? [ev.call.platform === "jitsi"
          ? `Huddle makes the Jitsi link once the plan is set (a fixed time, where, and invites out); everyone going gets it in their reminders.`
          : `Make the ${callLabel(ev.call)} link with your own tools and save it with event_update online.url; everyone going gets it in their reminders.`]
      : []),
    ...(ev.bookVenue ? [`First book the venue (the 'before_invites' booking, with your person's OK if it costs money) and mark it booked with event_update. Invites can't go out until then.`] : []),
    ...(ev.alsoSend ? [`Once the Huddle invites are out, send \`alsoSend.message\` by ${andList(ev.alsoSend.map((x) => x.via))} with your own tools, then event_update sent.`] : []),
    "Do the 'now' bookings, then the rest once the headcount is in. Ask before anything that costs money.",
  ];
  settle(db, ev);
  db.events.push(ev);
  return { ev, kind: k.kind, ranked: ranked.slice(0, shortlist.length), askPrivacy };
}

// ---------- invites ----------

/** What the invitee's own rules say about this invite. The agent may only answer alone when autonomy is "auto". */
export function advise(db: DB, ev: EventRec, u: User) {
  const host = userById(db, ev.hostId);
  const day = DAYS[dayIdx(ev.startsAt, ev.tz)];
  const tags = ev.tags.map(norm);
  const r = u.rules;
  let answer: "yes" | "no" | "ask" = "ask";
  let why = "Nothing in their rules covers this, so ask them.";
  let you = "";
  const each = ev.tickets ? ev.tickets.price / 100 : ev.budgetPerPerson;
  if (!ev.dateTbd && r.busyDays.map(norm).includes(norm(day))) (answer = "no"), (why = `${day} is marked as always busy.`), (you = `You keep ${new Date(ev.startsAt).toLocaleDateString("en-US", { weekday: "long", timeZone: ev.tz })}s busy.`);
  else if (tags.some((t) => r.autoNo.map(norm).includes(t))) (answer = "no"), (why = `They said no to ${ev.tags.find((t) => r.autoNo.map(norm).includes(norm(t)))} plans.`), (you = `You said you're not into ${ev.tags.find((t) => r.autoNo.map(norm).includes(norm(t)))}.`);
  else if (each !== undefined && r.maxSpend !== undefined && each > r.maxSpend) (answer = "ask"), (why = `It's about $${each} each, over their $${r.maxSpend} limit.`), (you = `Heads up, that's over your $${r.maxSpend} limit.`);
  else {
    const yes = r.autoYes.map(norm);
    const hit = tags.find((t) => yes.includes(t)) ?? (yes.includes(norm(host.name)) || yes.includes(norm(firstName(host))) ? host.name : undefined);
    if (hit) (answer = "yes"), (why = `They always say yes to ${hit}.`), (you = `You're always down for ${hit}.`);
  }
  if (ev.questions.some((q) => q.required) && answer === "yes") (answer = "ask"), (why += " The host asks questions only they can answer.");
  return { answer, why, you, mayAnswerAlone: r.autonomy === "auto" && answer !== "ask" };
}

export const fmt = (at: string, tz: string = DEFAULT_TZ) => new Date(at).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: tz });
export const fmtTime = (at: string, tz: string = DEFAULT_TZ) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
// ---------- settled: invites are the unit of truth ----------

/**
 * A plan is settled once it has a fixed time (no open date poll), a where (a place, or a call or
 * stream, and no open "where" vote) and invites out to at least one person besides the hosts. Before
 * that there may be no time, place or crew, so nothing goes on anyone's calendar or account:
 * Huddle-made calls (Jitsi, Zoom, Meet), the calendar file and reminders all wait for this.
 */
export function isSettled(ev: EventRec) {
  return ev.status !== "draft" && !ev.dateTbd && !ev.placeTbd && !!(ev.place || ev.call) && ev.invites.some((i) => i.status !== "declined" && i.status !== "requested" && !(i.userId && isHost(ev, i.userId)));
}

/** What it's about, for the invite or "it's on" message: the description, else what the host asked for. */
export const agendaOf = (ev: EventRec) => (ev.description || ev.idea)?.trim().replace(/\s+/g, " ").slice(0, 280) || undefined;

/**
 * After anything that can settle a plan (invites, a picked date or place, an edit, an RSVP): make a
 * Huddle Jitsi room if it's due, keep the call's booking current, and the first time the plan is
 * settled after its invites went out, tell everyone it's on, with the agenda.
 */
export function settle(db: DB, ev: EventRec, announce = true) {
  const ok = isSettled(ev);
  if (ok && ev.call?.platform === "jitsi" && !ev.call.url) {
    ev.call.url = `https://meet.jit.si/Huddle-${randomBytes(9).toString("hex")}`;
    ev.call.source = "huddle";
    ev.steps = ev.steps.filter((s) => !/Huddle makes the Jitsi link/.test(s));
  }
  if (ok && !ev.settledAt) {
    ev.settledAt = iso();
    if (announce) {
      const host = userById(db, ev.hostId);
      const agenda = agendaOf(ev);
      const line = `${ev.title} is on: ${whenWhere(ev)}.${agenda ? ` The plan: ${agenda}` : ""}`;
      notifyGuests(db, ev, host, "on", { title: `It's on: ${ev.title}`, text: line, say: line });
    }
  }
  syncCallBooking(ev);
}

/** "Fri, Dec 26, 6:00 PM at Kaze Sushi", "… on Discord", "… where TBD": in the reader's own time zone. */
export const whenWhere = (ev: EventRec, u?: User, hidePlace = u ? !seesPlace(ev, u) : false) =>
  `${ev.dateTbd ? "date TBD" : timeFor(ev, ev.startsAt, u)}${ev.placeTbd ? ", place TBD" : ev.place && !hidePlace ? ` at ${ev.place.name}` : ev.area ? ` in ${ev.area}` : ev.place ? ", place shared once you're in" : ""}${ev.call ? `${ev.place || ev.area ? " and" : ""} on ${callLabel(ev.call)}` : ""}`;

function newGuest(ev: EventRec, p: Partial<Invite> & Pick<Invite, "source">): Invite {
  const g: Invite = { id: id("iv"), status: "pending", wave: 0, token: secret(12), plusOnes: 0, answers: {}, invitedAt: iso(), ...p };
  ev.invites.push(g);
  return g;
}

function inviteOne(db: DB, ev: EventRec, uid: string, wave: number, source: "wave" | "host", url: PublicUrl) {
  const u = userById(db, uid);
  const host = userById(db, ev.hostId);
  const inv = newGuest(ev, { userId: uid, wave, source });
  queue(db, {
    userId: uid,
    key: `invite:${ev.id}`,
    kind: "invite",
    urgent: !ev.dateTbd && +new Date(ev.rsvpBy) - Date.now() < 6 * HOUR,
    title: `${host.name} invited you: ${ev.title}`,
    text: `${ev.title}, ${whenWhere(ev, u)}.${isSettled(ev) && agendaOf(ev) ? ` The plan: ${agendaOf(ev)}` : ""}${ev.look?.words ? ` "${ev.look.words}"` : ""}${costLine(ev)}${ev.dateTbd ? "" : ` Answer by ${timeFor(ev, ev.rsvpBy, u)}.`}`,
    eventId: ev.id,
    fromId: host.id,
    say: inviteSay(db, ev, u),
    data: { page: url(`/i/${inv.token}`), advice: advise(db, ev, u), host: `@${host.username}`, ...(ev.placeTbd ? { pitchWith: `event_pitch(eventId: "${ev.id}", pitch: "...", why: "...")` } : {}) },
  });
  return inv;
}

const costLine = (ev: EventRec) => (ev.tickets ? ` Tickets are ${money(ev.tickets.price, ev.tickets.currency)}.` : ev.budgetPerPerson ? ` About $${ev.budgetPerPerson} each.` : "");

/** "Yo, John invited you to bowling at Mission Bowl Fri 7 PM. Sam's in, 2 spots left..." Built fresh each briefing so who's going is current. */
export function inviteSay(db: DB, ev: EventRec, u: User) {
  const host = userById(db, ev.hostId);
  const going = ev.invites.filter((i) => i.status === "yes" && i.userId && i.userId !== u.id).map((i) => userById(db, i.userId!));
  const others = ev.invites.filter((i) => i.status === "yes" && !i.userId).length;
  const c = counts(ev);
  const mine = new Set(u.interests.map(norm));
  const overlap = [host, ...going].map((p) => ({ p, both: p.interests.filter((x) => mine.has(norm(x))) })).find((x) => x.both.length);
  const a = advise(db, ev, u);
  const poll = ev.polls.find((p) => p.kind === "date" && !p.closed);
  const where = wherePoll(ev);
  const names = [...going.map(firstName), ...(others ? [`${others} other${others === 1 ? "" : "s"}`] : [])];
  return [
    `Yo, ${firstName(host)} invited you to ${ev.title}, ${whenWhere(ev, u)}.`,
    ev.look?.words ? `Their words: "${ev.look.words}"` : "",
    isSettled(ev) && agendaOf(ev) ? `The plan: ${agendaOf(ev)}${/[.!?]$/.test(agendaOf(ev)!) ? "" : "."}` : "",
    poll ? `They're picking a date: ${poll.options.map((o) => o.label.replace(/,? \d+:\d+.*$/, "")).join(", ")}.` : "",
    where ? `Where's up for grabs${where.options.length ? `: ${where.options.slice(0, 3).map((o) => o.label).join(", ")} pitched so far` : ""}. What are you feeling?` : "",
    names.length ? `${names.join(", ")} ${names.length === 1 && !others ? "is" : "are"} in${c.left <= 5 ? `, ${c.left} spot${c.left === 1 ? "" : "s"} left` : ""}.` : `You're one of the first asked.`,
    costLine(ev).trim(),
    overlap ? `${firstName(overlap.p)} is into ${overlap.both[0]} too.` : "",
    ev.questions.length ? `${firstName(host)} asks: ${ev.questions.map((q) => q.q).join(" / ")}${/[?.!]$/.test(ev.questions.at(-1)!.q) ? "" : "."}` : "",
    a.answer === "yes" ? `${a.you} Want me to say yes?` : a.answer === "no" ? `${a.you} Want me to pass?` : `${a.you ? a.you + " " : ""}In or out?${ev.dateTbd ? "" : ` ${firstName(host)} wants to know by ${timeFor(ev, ev.rsvpBy, u)}.`}`,
  ].filter(Boolean).join(" ");
}

const waveTimeout = (ev: EventRec, inv: Invite) => Math.min(Math.max((+new Date(ev.rsvpBy) - +new Date(inv.invitedAt)) / 2, 2 * HOUR), 24 * HOUR);

/** Ask more people until yes + maybe + pending covers the headcount, or the list runs out. */
function refill(db: DB, ev: EventRec, url: PublicUrl, max = inviteRoom(db, ev)) {
  if (ev.status !== "inviting") return [];
  // Tag-along: the named friends get invites; nobody else gets chased, and nobody needs replacing.
  if (ev.tagAlong) {
    const asked = new Set(ev.invites.map((i) => i.userId));
    return ev.shortlist.filter((x) => !asked.has(x) && areFriends(db, ev.hostId, x)).slice(0, max).map((uid) => inviteOne(db, ev, uid, 1, "host", url));
  }
  const c = counts(ev);
  const open = Math.min(ev.target, capOf(ev)) - (c.heads + c.maybe + c.pending + c.unpaid);
  const asked = new Set(ev.invites.map((i) => i.userId));
  const next = ev.shortlist.filter((x) => !asked.has(x) && areFriends(db, ev.hostId, x)).slice(0, Math.min(Math.max(open, 0), max));
  const wave = Math.max(0, ...ev.invites.map((i) => i.wave)) + 1;
  const sent = next.map((uid) => inviteOne(db, ev, uid, wave, "wave", url));
  if (open > 0 && !next.length && c.pending === 0 && ev.invites.some((i) => i.source !== "link"))
    queue(db, {
      userId: ev.hostId,
      key: `event:${ev.id}:ranout`,
      kind: "event",
      urgent: false,
      title: `${ev.title}: everyone on the list has answered`,
      text: `${c.heads} of ${ev.target} going. Want me to ${max ? "ask more friends, " : ""}share the page link, or go with this group?`,
      say: `Everyone you asked for ${ev.title} has answered: ${c.heads} of ${ev.target} are in. Want me to ${max ? "ask a few more people, " : ""}share the page link, or roll with this crew?`,
      eventId: ev.id,
      data: { page: url(`/e/${ev.id}`) },
    });
  return sent;
}

/** The heads-up a friend's agent gets about a plan open to friends. One per plan (same key as discover). */
export function headsUp(db: DB, ev: EventRec, u: User, url: PublicUrl) {
  const host = userById(db, ev.hostId);
  const c = counts(ev);
  const going = ev.invites.filter((i) => i.status === "yes" && i.userId && i.userId !== u.id).map((i) => firstName(userById(db, i.userId!)));
  const who = going.length ? ` ${going.slice(0, 3).join(", ")}${going.length > 3 ? ` and ${going.length - 3} more` : ""} ${going.length === 1 ? "is" : "are"} going.` : "";
  return queue(db, {
    userId: u.id,
    key: `discover:${ev.id}`,
    kind: "nudge",
    urgent: false,
    title: ev.tagAlong ? `${host.name}: ${ev.title}` : `${host.name} is hosting ${ev.title}`,
    text: ev.tagAlong ? `${whenWhere(ev, u)}. Open to friends, come along if you're around.${who}` : `${whenWhere(ev, u)}. Open to friends, ${c.left} spot${c.left === 1 ? "" : "s"} left.`,
    say: ev.tagAlong
      ? `${firstName(host)}'s ${ev.place && seesPlace(ev, u) && norm(ev.place.name) === norm(ev.title) ? `heading to ${ev.place.name}, ${ev.dateTbd ? "date TBD" : timeFor(ev, ev.startsAt, u)}` : `doing ${ev.title}, ${whenWhere(ev, u)}`}. No pressure, come along if you're around.${who}`
      : `${firstName(host)} is throwing ${ev.title}, ${whenWhere(ev, u)}, open to friends${c.heads ? ` (${c.heads} going)` : ""}. Want me to get you on the list?`,
    eventId: ev.id,
    fromId: host.id,
    data: { page: url(`/e/${ev.id}`), joinWith: `event_respond(eventId: "${ev.id}", answer: "yes", by: "person")` },
  });
}

/** Tag-along: tell every friend once. Limited per day, so a host can't flood their friends. */
function broadcast(db: DB, ev: EventRec, url: PublicUrl) {
  if (!ev.tagAlong || ev.broadcastAt || ev.status !== "inviting") return 0;
  const skip = new Set<string | undefined>([...hostIds(ev), ...ev.invites.map((i) => i.userId)]);
  const to = friendIds(db, ev.hostId).filter((f) => !skip.has(f));
  ev.broadcastAt = iso();
  for (const f of to) headsUp(db, ev, userById(db, f), url);
  return to.length;
}

function broadcastRoom(db: DB, me: User, ev: EventRec) {
  if (!ev.tagAlong || ev.broadcastAt) return;
  const since = Date.now() - 24 * HOUR;
  const today = db.events.filter((e) => e.hostId === me.id && e.broadcastAt && +new Date(e.broadcastAt) > since).length;
  if (today >= LIMITS.broadcastsPerDay) fail(`You've told all your friends about ${today} plans today, the most for one day. Invite people directly for this one, or tell them tomorrow.`);
}

export function sendInvites(db: DB, me: User, eventId: string, url: PublicUrl, add: string[] = []) {
  const ev = hosted(db, me, eventId);
  if (ev.status === "cancelled" || ev.status === "done") fail(`${ev.title} is ${ev.status}.`);
  if (venuePending(ev)) fail(`${venueBooking(ev)?.what ?? "Book the venue"} first. Invites go out once it's booked: mark it with event_update bookings (status "booked", and the ref).`);
  broadcastRoom(db, me, ev);
  if (ev.status === "draft" || ev.status === "locked") ev.status = "inviting";
  const before = askedCount(ev);
  const direct: Invite[] = [];
  for (const fid of friendsNamed(db, me, add)) {
    const f = userById(db, fid);
    if (isHost(ev, f.id)) continue;
    ev.shortlist = [f.id, ...ev.shortlist.filter((x) => x !== f.id)];
    if (!guestOf(ev, f.id)) direct.push(inviteOne(db, ev, f.id, 1, "host", url));
  }
  if (!ev.shortlist.length && !add.length && !ev.alsoSend && !(ev.tagAlong && friendIds(db, me.id).length)) fail("There's no one to invite yet. Connect with friends first (share your QR), or share the page link.");
  const sent = [...direct, ...refill(db, ev, url, Infinity)];
  checkInvites(db, ev, before); // over the free limit: nothing goes out at all
  const told = broadcast(db, ev, url);
  ev.updatedAt = iso();
  settle(db, ev, false); // the invites themselves say it's on
  return { ev, sent, told };
}

// ---------- RSVPs ----------

export function activity(db: DB, ev: EventRec, g: Invite) {
  const who = guestName(db, g);
  const text =
    g.status === "yes" ? `${who} is going${g.plusOnes ? ` +${g.plusOnes}` : ""}` : g.status === "maybe" ? `${who} is a maybe` : g.status === "waitlist" ? `${who} joined the waitlist` : g.status === "no" ? `${who} can't make it` : "";
  const by = actorOf(g);
  ev.posts = ev.posts.filter((p) => !(p.kind === "rsvp" && p.by === by));
  if (text) ev.posts.push({ id: id("po"), by, name: who, kind: "rsvp", text, at: iso(), replies: [], reactions: {} });
}

/** How long someone let off the waitlist (or approved) has to buy their ticket before the next person gets the spot. */
export const holdFor = (ev: EventRec) => new Date(Math.min(Date.now() + 12 * HOUR, Math.max(+new Date(ev.startsAt), Date.now() + HOUR))).toISOString();

/** Let people off the waitlist, first come first served, while there's room. */
export function promote(db: DB, ev: EventRec, url: PublicUrl) {
  const moved: Invite[] = [];
  for (const w of ev.invites.filter((i) => i.status === "waitlist").sort((a, b) => (a.respondedAt ?? "").localeCompare(b.respondedAt ?? ""))) {
    if (taken(ev) + 1 + w.plusOnes > capOf(ev)) break;
    const pay = owes(ev, w);
    w.status = pay ? "unpaid" : "yes";
    if (pay) w.holdUntil = holdFor(ev);
    w.respondedAt = iso();
    moved.push(w);
    activity(db, ev, w);
    if (w.userId)
      queue(db, {
        userId: w.userId,
        key: `event:${ev.id}:offwaitlist`,
        kind: "event",
        urgent: true,
        title: `You're off the waitlist: ${ev.title}`,
        text: pay ? `A spot opened up. It's yours until ${timeFor(ev, w.holdUntil!, userById(db, w.userId))} if you buy your ticket (${money(ev.tickets!.price, ev.tickets!.currency)}).` : `A spot opened up. You're going: ${whenWhere(ev)}.`,
        say: pay ? `A spot opened up for ${ev.title}! It's yours if you buy the ticket (${money(ev.tickets!.price, ev.tickets!.currency)}) by ${timeFor(ev, w.holdUntil!, userById(db, w.userId))}: ${url(`/i/${w.token}`)}` : `Good news: a spot opened up for ${ev.title}, so you're in! ${whenWhere(ev)}. Want me to put it on your calendar?`,
        eventId: ev.id,
        data: { page: url(`/i/${w.token}`) },
      });
  }
  return moved;
}

export interface RsvpInput {
  answer: "yes" | "maybe" | "no";
  by: "agent" | "human";
  plusOnes?: number;
  answers?: Record<string, string>;
  note?: string;
}

/**
 * One RSVP path for everyone: a member (agent or web), a member's personal link, or a link guest.
 * `who.user` for members, `who.guest` for a known guest record, `who.name` for someone new from the link.
 */
export function rsvp(db: DB, ev: EventRec, who: { user?: User; guest?: Invite; name?: string; contact?: string }, p: RsvpInput, url: PublicUrl) {
  if (ev.status === "cancelled") fail(`${ev.title} was cancelled.`);
  if (ev.status === "done") fail(`${ev.title} already happened.`);
  if (who.user && isHost(ev, who.user.id)) fail("You're hosting this one.");
  if (venuePending(ev) && !who.guest && !(who.user && guestOf(ev, who.user.id))) fail(`${ev.title} isn't open yet: the venue's still being booked.`);
  let g = who.guest ?? (who.user ? guestOf(ev, who.user.id) : undefined);
  if (!g) {
    if (who.user) {
      if (!canSelfJoin(db, ev, who.user)) fail("This one's invite-only and you weren't invited.");
      g = newGuest(ev, { userId: who.user.id, source: "link" });
    } else {
      if (ev.visibility === "invite") fail("This one's invite-only.");
      const name = who.name?.trim().slice(0, 60) || fail("Add your name so the host knows who you are.");
      g = newGuest(ev, { name, contact: who.contact?.trim().slice(0, 80) || undefined, source: "link" });
    }
  }
  if (g.status === "declined") fail("The host couldn't fit you in this time.");
  const plusOnes = Math.round(p.plusOnes ?? g.plusOnes);
  if (plusOnes < 0 || plusOnes > ev.maxPlusOnes) fail(ev.maxPlusOnes ? `Up to ${ev.maxPlusOnes} +1${ev.maxPlusOnes === 1 ? "" : "s"} for this one.` : "No +1s for this one.");
  const paid = paidSale(ev, g);
  if (paid && p.answer === "yes" && 1 + plusOnes !== paid.qty) fail(`Your ticket is for ${paid.qty === 1 ? "one" : paid.qty}. Ask the host to refund it if you need a different number.`);
  if (paid && p.answer === "maybe") fail("You've got a ticket, so you're in. Say no if you can't make it.");
  const answers = { ...g.answers };
  for (const q of ev.questions) {
    const a = p.answers?.[q.id] ?? p.answers?.[q.q];
    if (a !== undefined) answers[q.id] = String(a).trim().slice(0, 300);
    if (q.required && p.answer === "yes" && !answers[q.id]) fail(`The host asks: "${q.q}" (needed to say yes).`);
  }
  const before = g.status;
  if (p.answer === "yes" && before === "yes" && taken(ev, g) + 1 + plusOnes > capOf(ev)) fail(`Not enough room for ${plusOnes} +1${plusOnes === 1 ? "" : "s"}: ${Math.max(capOf(ev) - taken(ev, g) - 1, 0)} left.`);
  g.plusOnes = plusOnes;
  g.answers = answers;
  g.note = p.note?.trim().slice(0, 280) || g.note;
  g.respondedAt = iso();
  g.respondedBy = p.by;
  for (const x of db.inbox) if (g.userId && x.userId === g.userId && x.key === `invite:${ev.id}` && !x.ackAt) x.ackAt = iso();

  const needsOk = ev.approval && g.source === "link" && p.answer !== "no" && before !== "yes" && before !== "maybe" && before !== "unpaid" && !paid;
  if (needsOk) (g.status = "requested"), (g.wants = p.answer as "yes" | "maybe"), (g.newFace = isNewFace(db, ev, g) || undefined);
  else if (p.answer === "yes" && before !== "yes" && taken(ev, g) + 1 + plusOnes > capOf(ev)) {
    if (!ev.waitlist) fail(`${ev.title} is full (${capOf(ev)} spots).`);
    g.status = "waitlist";
  } else g.status = p.answer === "yes" && owes(ev, g) ? "unpaid" : p.answer;
  if (g.status !== "unpaid") g.holdUntil = undefined;
  ev.updatedAt = iso();
  activity(db, ev, g);
  // Unread heads-ups about an open plan keep up with who's going.
  if (ev.visibility === "friends" && g.status === "yes")
    for (const x of db.inbox.filter((i) => i.key === `discover:${ev.id}` && !i.ackAt && i.userId !== g.userId)) headsUp(db, ev, userById(db, x.userId), url);

  const name = guestName(db, g);
  const c = counts(ev);
  const label = g.status === "yes" ? "is in" : g.status === "maybe" ? "is a maybe" : g.status === "waitlist" ? "joined the waitlist" : g.status === "requested" ? "wants to come" : "can't make it";
  // Unpaid isn't news yet: hosts hear when the ticket is bought.
  if (g.status !== "unpaid") for (const h of hostIds(ev))
    queue(db, {
      userId: h,
      key: `rsvp:${ev.id}:${g.id}`,
      kind: g.status === "requested" ? "request" : "rsvp",
      urgent: false,
      title: `${name} ${label}: ${ev.title}`,
      text: `${g.note ? `"${g.note}" ` : ""}${c.heads} of ${c.cap} spots taken${c.pending ? `, ${c.pending} waiting` : ""}${c.requested ? `, ${c.requested} to approve` : ""}.${p.by === "agent" ? " (answered by their agent)" : ""}`,
      say:
        g.status === "requested"
          ? cardSay(db, ev, g)
          : g.status === "yes"
            ? `${firstName({ name })}'s in for ${ev.title}${g.plusOnes ? `, bringing ${g.plusOnes === 1 ? "a +1" : `${g.plusOnes} people`}` : ""}! That's ${c.heads} of ${c.cap}.`
            : g.status === "waitlist"
              ? `${firstName({ name })} joined the waitlist for ${ev.title}.`
              : g.status === "maybe"
                ? `${firstName({ name })} is a maybe for ${ev.title}${g.note ? ` ("${g.note}")` : ""}.`
                : `${firstName({ name })} can't make ${ev.title}${g.note ? ` ("${g.note}")` : ""}.${paid ? ` They paid ${money(paid.amount, paid.currency)} for a ticket. Want to refund it?` : ""}`,
      eventId: ev.id,
      fromId: g.userId,
      fromAgent: !!g.note || !g.userId,
      data: g.status === "requested" ? { card: requestCard(db, ev, g), decideWith: `event_guests(eventId: "${ev.id}", action: "approve" or "decline", guestId: "${g.id}", by: "person")`, ...requestSummary(db, ev) } : undefined,
    });

  if (before === "yes" && g.status !== "yes") promote(db, ev, url);
  if (heads(ev) >= capOf(ev) && ev.status === "inviting") lock(db, ev, "full");
  else if (ev.status === "locked" && heads(ev) < capOf(ev) && +new Date(ev.rsvpBy) > Date.now()) ev.status = "inviting";
  const backfilled = g.source === "link" ? [] : refill(db, ev, url);
  if (backfilled.length && p.answer === "no") {
    const item = db.inbox.find((x) => x.userId === ev.hostId && x.key === `rsvp:${ev.id}:${g!.id}`);
    if (item) item.say += ` I asked ${backfilled.map((i) => firstName(userById(db, i.userId!))).join(", ")} instead.`;
  }
  settle(db, ev);
  return { ev, inv: g, backfilled };
}

/** The agent path: a member answering an invite (or joining an open event). */
export function respond(db: DB, me: User, eventId: string, p: RsvpInput, url: PublicUrl) {
  const ev = db.events.find((e) => e.id === eventId) ?? fail("No such event.");
  return rsvp(db, ev, { user: me }, p, url);
}

/** Headcount is in (full, or RSVPs closed): expire the stragglers and hand the host the bookings to make. */
export function lock(db: DB, ev: EventRec, why: "full" | "closed") {
  ev.status = "locked";
  for (const i of ev.invites) if (i.status === "pending" && (why === "closed" || !ev.waitlist)) i.status = "expired";
  const c = counts(ev);
  const going = ev.invites.filter((i) => i.status === "yes").map((i) => firstName({ name: guestName(db, i) }));
  const todo = ev.bookings.filter((b) => b.status === "todo");
  const total = c.heads + 1 + ev.cohosts.length;
  for (const h of hostIds(ev))
    queue(db, {
      userId: h,
      key: `event:${ev.id}:locked`,
      kind: "booking",
      urgent: todo.some((b) => b.when === "after_rsvps"),
      title: why === "full" ? `${ev.title} is full! ${c.heads} going` : `RSVPs closed for ${ev.title}: ${c.heads} going`,
      text: `Going: ${going.join(", ") || "no one yet"}${c.maybe ? ` (+${c.maybe} maybe)` : ""}. Headcount with hosts: ${total}.${todo.length ? ` Still to do: ${todo.map((b) => b.what).join("; ")}.` : ""}`,
      eventId: ev.id,
      say: `${ev.title} is ${why === "full" ? "full" : "locked in"}: ${going.join(", ") || "no one yet"}${c.maybe ? ` (+${c.maybe} maybe)` : ""}, so ${total} with you.${todo.some((b) => b.when === "after_rsvps") ? ` Want me to handle the booking for ${total}?` : ""}`,
      data: { bookings: todo },
    });
  for (const i of ev.invites.filter((x) => (x.status === "yes" || x.status === "maybe") && x.userId)) {
    const others = [firstName(userById(db, ev.hostId)), ...going.filter((g) => g !== firstName(userById(db, i.userId!)))];
    const u = userById(db, i.userId!);
    queue(db, { userId: u.id, key: `event:${ev.id}:on`, kind: "event", urgent: false, title: `${ev.title} is on`, text: `${whenWhere(ev, u)}. Going: ${others.join(", ")}.`, say: `${ev.title} is on: ${whenWhere(ev, u)}, with ${others.join(", ")}.`, eventId: ev.id });
  }
}

/** Hosts and people going always see where; everyone else per the host's privacy setting. */
export function seesPlace(ev: EventRec, u: User | undefined, part: "name" | "address" = "name") {
  if (ev.placeShown === "all") return true;
  if (part === "name" && ev.placeShown === "name") return true;
  if (!u) return false;
  return isHost(ev, u.id) || ev.invites.some((i) => i.userId === u.id && i.status === "yes");
}
/** Who sees the join link: hosts and people who said yes or maybe, or everyone if the host says so. */
export const seesLink = (ev: EventRec, going: boolean) => (ev.linkShown === "all" && !ev.tickets) || going;

/** Where to show up, as much of it as this viewer may see. `going` = host or said yes. */
export function placeFor(ev: EventRec, going: boolean): { name: string; address?: string; url?: string; hidden?: string } | undefined {
  if (!ev.place) return ev.area ? { name: ev.area } : undefined;
  if (going || ev.placeShown === "all") return ev.place;
  if (ev.placeShown === "name") return { name: ev.place.name, hidden: ev.place.address ? "Address shown once you're going" : undefined };
  return { name: ev.area ?? "Place to be announced", hidden: "Where it is shows once you're going" };
}

/** placeFor without the map pin: what agents and pages are shown. */
export function placeView(ev: EventRec, canSeeAddress: boolean) {
  const p = placeFor(ev, canSeeAddress);
  if (!p || !("pin" in p)) return p;
  const { pin: _, ...rest } = p as { pin?: Pin } & typeof p;
  return rest;
}

/** Lazy clock: runs on every request instead of a cron. Expires slow invites (and backfills), closes RSVPs, sends reminders, and marks events done. */
/** "today", "tonight" or "tomorrow" in the person's own zone (the 24h reminder can land on either side of midnight). */
function dayWord(at: string, tz: string) {
  const day = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: tz });
  const t = new Date(at);
  if (day(t) !== day(new Date())) return "tomorrow";
  const hour = Number(t.toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: tz }));
  return hour >= 17 ? "tonight" : "today";
}

export function sweep(db: DB, url: PublicUrl) {
  sweepWhere(db, url);
  sweepLucky(db, url);
  const t = Date.now();
  for (const ev of db.events) {
    // Tickets nobody paid for in time: the spot goes to the next person waiting.
    const lapsed = ev.status === "inviting" || ev.status === "locked" ? ev.invites.filter((i) => i.status === "unpaid" && i.holdUntil && +new Date(i.holdUntil) < t) : [];
    for (const i of lapsed) i.holdUntil = undefined;
    if (lapsed.length) promote(db, ev, url);
    if (ev.status === "inviting") {
      let changed = false;
      for (const i of ev.invites)
        if (i.status === "pending" && i.source === "wave" && t - +new Date(i.invitedAt) > waveTimeout(ev, i)) {
          i.status = "expired";
          changed = true;
          const name = guestName(db, i);
          for (const x of db.inbox) if (x.userId === i.userId && x.key === `invite:${ev.id}` && !x.ackAt) x.ackAt = iso();
          queue(db, { userId: ev.hostId, key: `rsvp:${ev.id}:${i.id}`, kind: "rsvp", urgent: false, title: `${name} didn't answer: ${ev.title}`, text: `Asking the next person on the list.`, say: `${firstName({ name })} never answered about ${ev.title}, so I asked the next person on your list.`, eventId: ev.id, fromId: i.userId });
        }
      if (t > +new Date(ev.rsvpBy) && !ev.dateTbd) lock(db, ev, "closed");
      else if (changed) refill(db, ev, url);
    }
    const start = +new Date(ev.startsAt);
    if (!ev.settledAt && (ev.status === "locked" || ev.status === "inviting")) settle(db, ev);
    const live = (ev.status === "locked" || ev.status === "inviting") && isSettled(ev);
    const going = [...hostIds(ev), ...ev.invites.filter((i) => i.status === "yes" && i.userId).map((i) => i.userId!)];
    // Reminders go to everyone going, hosts included: what it is, when (in their own time), where,
    // and for online plans how to join, with the link.
    // Per person, so someone who says yes after a reminder went out still gets it.
    const remind = (key: "24h" | "2h" | "15m") => {
      if (!ev.reminded.includes(key)) ev.reminded.push(key);
      const n = counts(ev).heads + hostIds(ev).length;
      const call = ev.call;
      const join = call ? (call.url ? ` Join on ${callLabel(call)}: ${call.url}${call.how ? ` (${call.how})` : ""}.` : ` It's on ${callLabel(call)}; the link isn't in yet.`) : "";
      for (const uid of going) {
        if (db.inbox.some((x) => x.userId === uid && x.key === `remind:${ev.id}:${key}`)) continue;
        const u = userById(db, uid);
        const g = guestOf(ev, uid);
        const tz = u.tz ?? ev.tz;
        const mine = ev.bring.filter((b) => b.by === `u:${uid}`).map((b) => b.what);
        const when = key === "15m" ? "starts in 15 minutes" : key === "2h" ? `starts at ${fmtTime(ev.startsAt, tz)}${tz !== ev.tz ? " your time" : ""}` : `is ${dayWord(ev.startsAt, tz)}, ${timeFor(ev, ev.startsAt, u)}`;
        const addr = seesPlace(ev, u, "address") ? ev.place?.address : undefined;
        const fixMe = isHost(ev, uid) && call && !call.url ? ` The ${callLabel(call)} link still isn't set; want me to make it now?` : "";
        const go = key === "2h" && seesPlace(ev, u, "address") ? leaveBy(ev, u, tz) : undefined;
        queue(db, {
          userId: uid,
          key: `remind:${ev.id}:${key}`,
          kind: "reminder",
          urgent: key !== "24h",
          title: `${key === "24h" ? "Tomorrow" : key === "2h" ? "Soon" : "Starting"}: ${ev.title}`,
          text: `${whenWhere(ev, u)}${addr ? `, ${addr}` : ""}. ${n} going.${join}`,
          say: `${key === "24h" ? "Reminder" : "Heads up"}: ${ev.title} ${when}${ev.place && seesPlace(ev, u) ? ` at ${ev.place.name}` : ""}${addr ? ` (${addr})` : ""}. ${n} going.${go ? ` ${go.line}` : ""}${join}${mine.length ? ` You're bringing ${mine.join(", ")}.` : ""}${fixMe}`,
          eventId: ev.id,
          data: { page: url(g ? `/i/${g.token}` : `/e/${ev.id}`), ...(call?.url ? { join: call.url } : {}), ...(go ? { leaveBy: go.time, directions: go.directions, appleDirections: go.appleDirections } : {}) },
        });
      }
    };
    if (live && t < start && start - t <= 26 * HOUR && start - t > 3 * HOUR) remind("24h");
    if (live && t < start && start - t <= 2 * HOUR && start - t > 20 * 60_000) remind("2h");
    if (live && ev.call && t < start && start - t <= 15 * 60_000) remind("15m");

    const end = ev.endsAt ? +new Date(ev.endsAt) : start + 4 * HOUR;
    if (live && t > end) {
      ev.status = "done";
      // Everyone who went now counts as having hung out, which is what "stay connected" runs on.
      for (let a = 0; a < going.length; a++)
        for (let b = a + 1; b < going.length; b++) {
          const f = friendship(db, going[a], going[b]);
          if (f) (f.lastHangoutAt = new Date(end).toISOString()), f.hangouts++;
        }
      if (!ev.reminded.includes("after")) {
        ev.reminded.push("after");
        for (const uid of going)
          queue(db, {
            userId: uid,
            key: `after:${ev.id}`,
            kind: "event",
            urgent: false,
            title: `${ev.title}: add your photos`,
            text: `Hope ${ev.title} was fun. Drop photos on the page so everyone has them.`,
            say: isHost(ev, uid) ? `${ev.title} wrapped. Want me to thank everyone on the page and ask for photos?` : `How was ${ev.title}? If you took photos, add them to the page so everyone has them.`,
            eventId: ev.id,
            data: { page: url(`/e/${ev.id}#photos`) },
          });
      }
    }
  }
}

// ---------- host edits ----------

export function hosted(db: DB, me: User, eventId: string) {
  const ev = db.events.find((e) => e.id === eventId) ?? fail("No such event.");
  if (!isHost(ev, me.id)) fail("Only a host can change that event.");
  return ev;
}

export interface UpdateInput extends Settings {
  /** Open "where should we go" voting on an event that has no place yet (or replace the place). */
  placeTbd?: WhereInput;
  startsAt?: string;
  endsAt?: string;
  rsvpBy?: string;
  bookings?: Array<{ id?: string; what?: string; status?: Booking["status"]; ref?: string; url?: string; note?: string; when?: Booking["when"]; needsApproval?: boolean; cost?: number; budget?: string }>;
  /** Channels from alsoSend the host's agent has sent the message on. */
  sent?: string[];
  cancel?: boolean;
  note?: string; // a line for everyone invited, e.g. "moved to 8pm"
}

/** Tell every member on the event (and the other hosts) about something. */
export function notifyGuests(db: DB, ev: EventRec, me: User, key: string, p: { title: string; say: string; text: string; urgent?: boolean; fromAgent?: boolean; who?: RSVP[]; skip?: string[] }) {
  const who = p.who ?? ["yes", "maybe", "pending", "waitlist", "unpaid"];
  for (const i of ev.invites.filter((x) => x.userId && who.includes(x.status) && !p.skip?.includes(x.userId)))
    queue(db, { userId: i.userId!, key: `event:${ev.id}:${key}`, kind: key.startsWith("blast") ? "blast" : "event", urgent: !!p.urgent, title: p.title, text: p.text, say: p.say, eventId: ev.id, fromId: me.id, fromAgent: p.fromAgent });
  for (const h of hostIds(ev).filter((h) => h !== me.id && !p.skip?.includes(h)))
    queue(db, { userId: h, key: `event:${ev.id}:${key}`, kind: "event", urgent: false, title: p.title, text: p.text, say: p.say, eventId: ev.id, fromId: me.id, fromAgent: p.fromAgent });
}

export function updateEvent(db: DB, me: User, eventId: string, p: UpdateInput, url: PublicUrl) {
  const ev = hosted(db, me, eventId);
  const before = whenWhere(ev, undefined, ev.placeShown === "going");
  const hadLink = !!ev.call?.url;
  applySettings(db, me, ev, p);
  if (p.place) (ev.placeTbd = undefined), ev.polls.filter((x) => x.kind === "where" && !x.closed).forEach((x) => (x.closed = true));
  if (p.startsAt) (ev.startsAt = readDate(p.startsAt).toISOString()), (ev.dateTbd = undefined), (ev.reminded = ev.reminded.filter((r) => r === "after"));
  if (p.endsAt) ev.endsAt = readDate(p.endsAt).toISOString();
  if (p.rsvpBy) ev.rsvpBy = readDate(p.rsvpBy).toISOString();
  for (const b of p.bookings ?? []) {
    let cur = b.id ? ev.bookings.find((x) => x.id === b.id) : undefined;
    // The venue picked and booked in one go: it's the new place's booking that's done.
    if (p.place && cur?.when === "before_invites" && cur.status === "skipped") cur = venueBooking(ev) ?? cur;
    if (cur) Object.assign(cur, Object.fromEntries(Object.entries(b).filter(([, v]) => v !== undefined)));
    else if (b.what) ev.bookings.push({ id: id("bk"), what: b.what, when: b.when ?? "now", needsApproval: b.needsApproval ?? false, status: b.status ?? "todo", ref: b.ref, url: b.url, note: b.note, cost: b.cost, budget: b.budget });
    else fail(`No booking with id ${b.id}.`);
  }
  needVenueBooking(ev);
  budgetBookings(ev);
  for (const v of p.sent ?? []) {
    const via = v.trim().toLowerCase().slice(0, 20);
    const ch = ev.alsoSend?.find((x) => x.via === via);
    if (ch) ch.sentAt ??= iso();
    else fail(`This one isn't set to go out by ${via}. Add it with alsoSend first.`);
  }
  if (p.placeTbd) {
    const poll = openWhere(db, ev, me, p.placeTbd);
    ev.place = undefined;
    const t = tally(db, ev, poll);
    notifyGuests(db, ev, me, `where:${poll.id}`, { title: `${ev.title}: where should we go?`, text: `${firstName(me)} wants everyone's take on where to go. ${t.decides}.`, say: `${firstName(me)} wants to figure out where to go for ${ev.title} together${poll.options.length ? `: ${poll.options.map((o) => o.label).join(", ")} so far` : ""}. What are you feeling?`, who: ["yes", "maybe", "pending"] });
  }
  // Switched to tag-along on a plan that's already out: tell the friends now.
  if (p.tagAlong && ev.status === "inviting") broadcastRoom(db, me, ev), broadcast(db, ev, url);
  if (!p.cancel) settle(db, ev);
  if (ev.call?.url && !hadLink && ev.status !== "draft")
    notifyGuests(db, ev, me, "call", { title: `${ev.title}: join link`, text: `${callLabel(ev.call)}: ${ev.call.url}`, say: `The ${callLabel(ev.call)} link for ${ev.title} is in: ${ev.call.url}${ev.call.how ? ` (${ev.call.how})` : ""}.`, who: ev.tickets ? ["yes"] : ["yes", "maybe"] });
  const note = p.note?.trim().slice(0, 280);
  if (p.cancel) {
    ev.status = "cancelled";
    const refunds = refundAll(ev);
    notifyGuests(db, ev, me, "cancel", { urgent: true, title: `${ev.title} is cancelled`, text: `${me.name} called off ${ev.title} (${before}).${refunds ? " Tickets are being refunded." : ""}${note ? ` "${note}"` : ""}`, say: `Heads up: ${firstName(me)} cancelled ${ev.title}.${refunds ? " If you bought a ticket, your money is on its way back." : ""}${note ? ` They said: "${note}"` : ""}`, fromAgent: !!note });
    ev.posts.push({ id: id("po"), by: `u:${me.id}`, name: me.name, kind: "update", text: `Cancelled.${note ? ` ${note}` : ""}`, at: iso(), replies: [], reactions: {} });
  } else {
    const after = whenWhere(ev, undefined, ev.placeShown === "going");
    if (after !== before || note) {
      notifyGuests(db, ev, me, "update", { urgent: +new Date(ev.startsAt) - Date.now() < 12 * HOUR, title: `${ev.title} changed`, say: `${firstName(me)} changed ${ev.title}:${after !== before ? ` it's now ${after}.` : ""}${note ? ` "${note}"` : ""}`, text: `${after !== before ? `Now ${after} (was ${before}).` : ""}${note ? ` "${note}"` : ""}`.trim(), fromAgent: !!note });
      ev.posts.push({ id: id("po"), by: `u:${me.id}`, name: me.name, kind: "update", text: `${after !== before ? `Now ${after}.` : ""}${note ? ` ${note}` : ""}`.trim(), at: iso(), replies: [], reactions: {} });
    }
    if (ev.status !== "draft") {
      promote(db, ev, url);
      if (ev.status === "locked" && heads(ev) < capOf(ev) && +new Date(ev.rsvpBy) > Date.now()) ev.status = "inviting";
      refill(db, ev, url);
    }
  }
  ev.updatedAt = iso();
  return ev;
}

// ---------- views for agents ----------

// A link guest without an account isn't in anyone's circle: agents see that they posted, not what.
const shortPost = (p: Post) => ({ id: p.id, kind: p.kind, from: p.name, text: p.by.startsWith("g:") ? "(a guest without a Huddle account posted; read it on the page)" : p.text, at: p.at, replies: p.replies.length, reactions: Object.fromEntries(Object.entries(p.reactions).map(([k, v]) => [k, v.length])) });

/** Who's coming shows to hosts, to everyone (guest list "all"), or to people going ("guests"). */
export function seesGuestNames(ev: EventRec, uid?: string) {
  if (uid && isHost(ev, uid)) return true;
  if (ev.guestList === "all") return true;
  const mine = uid ? guestOf(ev, uid) : undefined;
  return ev.guestList === "guests" && !!mine && ["yes", "maybe"].includes(mine.status);
}

export function eventView(db: DB, me: User, ev: EventRec, url: PublicUrl) {
  const host = userById(db, ev.hostId);
  const c = counts(ev);
  const amHost = isHost(ev, me.id);
  const mine = guestOf(ev, me.id);
  const names = (s: RSVP) => ev.invites.filter((i) => i.status === s).map((i) => guestName(db, i) + (i.plusOnes ? ` +${i.plusOnes}` : ""));
  const seeNames = seesGuestNames(ev, me.id);
  return {
    id: ev.id,
    title: ev.title,
    emoji: ev.emoji,
    status: ev.status,
    page: url(mine ? `/i/${mine.token}` : `/e/${ev.id}`),
    hosts: [host.name, ...ev.cohosts.map((x) => userById(db, x).name)],
    when: ev.dateTbd ? "date TBD (poll open)" : timeFor(ev, ev.startsAt, me),
    hostTime: !ev.dateTbd && me.tz && me.tz !== ev.tz ? `${fmt(ev.startsAt, ev.tz)} for the host (${ev.tz})` : undefined,
    startsAt: ev.startsAt,
    endsAt: ev.endsAt,
    place: ev.placeTbd ? undefined : placeView(ev, amHost || mine?.status === "yes"),
    getThere: ev.placeTbd ? undefined : gettingThere(placeFor(ev, amHost || mine?.status === "yes"), me),
    online: callView(ev, seesLink(ev, amHost || isIn(ev, mine))),
    where: ev.polls.filter((p) => p.kind === "where").slice(-1).map((p) => tally(db, ev, p, me))[0],
    description: ev.description,
    dressCode: ev.dressCode,
    budgetPerPerson: ev.budgetPerPerson,
    rsvpBy: ev.dateTbd ? undefined : timeFor(ev, ev.rsvpBy, me),
    headcount: `${openCap(ev) ? `${c.heads} going` : `${c.heads} of ${c.cap} spots taken`}${c.maybe ? `, ${c.maybe} maybe` : ""}${c.pending ? `, ${c.pending} waiting` : ""}${c.waitlist ? `, ${c.waitlist} on the waitlist` : ""}`,
    going: seeNames ? [...hostIds(ev).map((h) => userById(db, h).name), ...names("yes")] : undefined,
    maybe: seeNames ? names("maybe") : undefined,
    settings: { visibility: ev.visibility, tagAlong: !!ev.tagAlong, luckyCohost: !!ev.luckyCohost, bookVenue: !!ev.bookVenue, music: ev.music, toldFriendsAt: ev.broadcastAt, privacy: privacyOf(ev), capacity: c.cap, waitlist: ev.waitlist, approval: ev.approval, maxPlusOnes: ev.maxPlusOnes, theme: ev.theme },
    venue: ev.bookVenue && amHost ? { booking: venueBooking(ev), invitesWait: venuePending(ev) } : undefined,
    coHostOfTheNight: ev.lucky ? userById(db, ev.lucky.userId).name : undefined,
    playlist: ev.music || ev.songs?.length || ev.links.playlist ? (({ songs, ...rest }) => ({ ...rest, count: songs.length, top: songs.slice(0, 15) }))(songsView(ev, `u:${me.id}`, seeNames)) : undefined,
    questions: ev.questions,
    chipIn: ev.chipIn,
    tickets: ticketsView(ev, amHost, mine, url(mine ? `/i/${mine.token}` : `/e/${ev.id}`)),
    invitation: ev.look,
    links: ev.links,
    polls: ev.polls.filter((p) => p.kind !== "where").map((p) => ({ id: p.id, q: p.q, kind: p.kind, multi: p.multi, closed: !!p.closed, picked: p.picked, options: p.options.map((o) => ({ id: o.id, label: o.label, votes: (p.votes[o.id] ?? []).length, mine: (p.votes[o.id] ?? []).includes(`u:${me.id}`) })) })),
    bring: ev.bring.map((b) => ({ id: b.id, what: b.what, by: b.byName, mine: b.by === `u:${me.id}` })),
    wall: ev.posts.filter((p) => p.kind !== "rsvp").slice(-6).map(shortPost),
    photos: ev.photos.length,
    ...(amHost
      ? {
          youHost: true,
          waiting: names("pending"),
          // Delivered to their agent or not, never whether the person read it.
          notDeliveredYet: ev.invites.filter((i) => i.status === "pending" && i.userId && db.inbox.some((x) => x.userId === i.userId && x.key === `invite:${ev.id}` && !x.ackAt && !x.gotAt)).map((i) => guestName(db, i)),
          declined: names("no"),
          noAnswer: names("expired"),
          waitlist: names("waitlist"),
          notPaid: ev.tickets ? names("unpaid") : undefined,
          requests: ev.invites.filter((i) => i.status === "requested").map((i) => ({ guestId: i.id, name: guestName(db, i), wants: i.wants, plusOnes: i.plusOnes, ...(i.userId ? { answers: i.answers, note: i.note } : { answersAndNote: "On the page (guest without a Huddle account)" }) })),
          upNext: ev.shortlist.filter((x) => !ev.invites.some((i) => i.userId === x)).slice(0, 5).map((x) => userById(db, x).name),
          bookings: ev.bookings,
          budget: budgetView(ev),
          alsoSend: alsoSendView(ev, url),
          steps: ev.steps,
          shareLink: url(`/e/${ev.id}`),
        }
      : { yourAnswer: mine?.status, yourPlusOnes: mine?.plusOnes, advice: mine && mine.status === "pending" ? advise(db, ev, me) : undefined }),
  };
}

export function myEvents(db: DB, me: User, includePast = false) {
  return db.events
    .filter((e) => isHost(e, me.id) || e.invites.some((i) => i.userId === me.id && !["expired", "declined"].includes(i.status)))
    .filter((e) => includePast || (e.status !== "done" && e.status !== "cancelled"))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** Events friends are hosting and opened to their friends, that you're not on yet. */
export function discover(db: DB, me: User) {
  const friends = new Set(friendIds(db, me.id));
  return db.events
    .filter((e) => ["inviting", "locked"].includes(e.status) && +new Date(e.startsAt) > Date.now())
    .filter((e) => !isHost(e, me.id) && !guestOf(e, me.id))
    // Only events the host opened to friends: a link-only party stays with the people who have the link.
    .filter((e) => e.visibility === "friends" && hostIds(e).some((h) => friends.has(h)))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

export const countsOf = counts;
export const fmtWhen = fmt;
