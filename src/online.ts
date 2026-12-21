// Online hangouts and open plans.
//
// Online: an event can have a call or a stream (Zoom, Meet, Discord, ...), alone or next to a real
// place. The join link comes from the host's saved room, from Huddle (a Jitsi room needs no
// account; Zoom and Meet when the host connected that account, see meetings.ts), or from the host's
// agent, which makes the meeting with its own Zoom or calendar tools the same way it books a table:
// it's a booking on the event until the link is in.
//
// Open plans ("where should we go?"): anyone on the event pitches a spot or a kind of food, votes,
// and vetoes. Whoever the host chose settles it: the top pick when the vote closes, the host, or a
// friend ("let Sam pick"). The tally hands the decider's agent everyone's food preferences,
// favourite spots and rough area, so it can find a compromise with its own maps and reviews tools.
import { CALL_PLATFORMS, fail, id, type Actor, type Call, type CallPlatform, type DB, type EventRec, type PlaceIdea, type Poll, type PollOption, type User } from "./store.js";
import { safeUrl } from "./guard.js";
import { keepPin, whereTravel } from "./maps.js";
import { findFriend, firstName, iso, liveLocation, norm, queue, userById } from "./social.js";
import { drawOne, goingMembers } from "./fun.js";
import { fmt, guestName, guestOf, hostIds, isHost, isSettled, notifyGuests, settle, type PublicUrl } from "./events.js";

const HOUR = 3_600_000;

export const PLATFORMS: Record<CallPlatform, { label: string; sites: string[]; make: string }> = {
  zoom: { label: "Zoom", sites: ["zoom.us", "zoom.com"], make: "Create a Zoom meeting with your Zoom or calendar tools" },
  meet: { label: "Google Meet", sites: ["meet.google.com"], make: "Add a calendar event with a Google Meet link with your calendar tools" },
  discord: { label: "Discord", sites: ["discord.gg", "discord.com"], make: "Get an invite link to the Discord server or voice channel (or ask your person for it)" },
  teams: { label: "Teams", sites: ["teams.microsoft.com", "teams.live.com"], make: "Create a Teams meeting with your calendar tools" },
  facetime: { label: "FaceTime", sites: ["facetime.apple.com"], make: "Make a FaceTime link (FaceTime app: Create Link)" },
  whatsapp: { label: "WhatsApp", sites: ["chat.whatsapp.com", "call.whatsapp.com"], make: "Make a WhatsApp call or group link" },
  jitsi: { label: "Jitsi", sites: ["meet.jit.si"], make: "Huddle makes Jitsi rooms itself" },
  whereby: { label: "Whereby", sites: ["whereby.com"], make: "Make a Whereby room" },
  twitch: { label: "Twitch", sites: ["twitch.tv"], make: "Get the Twitch channel link" },
  youtube: { label: "YouTube", sites: ["youtube.com", "youtu.be"], make: "Get the YouTube stream link" },
};

export interface CallInput {
  platform: CallPlatform;
  url?: string;
  how?: string;
}

const onSites = (u: string, sites: string[]) => {
  const h = new URL(u).hostname.toLowerCase();
  return sites.some((s) => h === s || h.endsWith(`.${s}`));
};

/** A join link for this platform: https, on that platform's own site. */
export function callUrl(platform: CallPlatform, u: string) {
  const meta = PLATFORMS[platform] ?? fail(`Online options: ${CALL_PLATFORMS.join(", ")}.`);
  const v = safeUrl(u, ["call"], `${meta.label} link`)!;
  return onSites(v, meta.sites) ? v : fail(`That isn't a ${meta.label} link (it should be on ${meta.sites.join(" or ")}).`);
}

/** Saved rooms on a profile: each must be a link for its platform. */
export function cleanRooms(rooms: Partial<Record<string, string | null>>) {
  const out: Partial<Record<CallPlatform, string>> = {};
  for (const [k, v] of Object.entries(rooms)) {
    if (!CALL_PLATFORMS.includes(k as CallPlatform)) fail(`Rooms can be: ${CALL_PLATFORMS.join(", ")}.`);
    if (v) out[k as CallPlatform] = callUrl(k as CallPlatform, v);
  }
  return out;
}

export function makeCall(me: User, p: CallInput | null, prev?: Call): Call | undefined {
  if (p === null) return undefined;
  if (!CALL_PLATFORMS.includes(p.platform)) fail(`Online options: ${CALL_PLATFORMS.join(", ")}.`);
  const same = prev?.platform === p.platform ? prev : undefined;
  const call: Call = { platform: p.platform, how: p.how?.trim().slice(0, 140) || same?.how };
  if (p.url) (call.url = callUrl(p.platform, p.url)), (call.source = "host");
  else if (same?.url) (call.url = same.url), (call.source = same.source);
  else if (me.rooms[p.platform]) (call.url = me.rooms[p.platform]), (call.source = "room");
  // A Huddle-made Jitsi room (like a Zoom or Meet) waits until the plan is settled: see settle in events.ts.
  return call;
}

/** While the link is missing, the host's agent has a booking to make it; once it's in, the booking is done. */
export function syncCallBooking(ev: EventRec) {
  const b = ev.bookings.find((x) => x.id.startsWith("bk_call"));
  if (ev.call && !ev.call.url) {
    const meta = PLATFORMS[ev.call.platform];
    const m = ev.meeting;
    const account = m && (m.provider === "zoom" ? "Zoom" : "Google");
    const failed = m?.error ? ` (Huddle couldn't make it on the connected ${account} account: ${m.error})` : "";
    const what = huddleWaits(ev)
      ? `Nothing to do: Huddle makes the ${meta.label} link for ${ev.title}${ev.call.platform === "jitsi" ? "" : ` on the host's connected ${account}`} once the plan is set (a fixed time, where, and invites out).`
      : `${meta.make} for ${ev.title} (${ev.dateTbd ? "once the date is set" : fmt(ev.startsAt, ev.tz)}), then save it with event_update online.url.${failed}`;
    if (b) Object.assign(b, { what, status: "todo" });
    else ev.bookings.unshift({ id: id("bk_call"), what, when: "now", needsApproval: false, status: "todo" });
  } else if (b) {
    if (ev.call?.url) Object.assign(b, { status: "booked", url: ev.call.url });
    else ev.bookings = ev.bookings.filter((x) => x !== b);
  }
}

export const callLabel = (c: Call) => PLATFORMS[c.platform].label;

/** A draft whose Zoom or Meet Huddle will make on the host's connected account once the invites go out. */
const huddleWaits = (ev: EventRec) =>
  !!ev.call && !ev.call.url && ((ev.call.platform === "jitsi" && !isSettled(ev)) || (!!ev.meeting?.waiting && (ev.meeting.provider === "zoom" ? "zoom" : "meet") === ev.call.platform));

/** What an agent or page sees: the link only for hosts and people going. */
export function callView(ev: EventRec, canSee: boolean) {
  const c = ev.call;
  if (!c) return undefined;
  return {
    platform: c.platform,
    on: callLabel(c),
    how: c.how,
    url: canSee ? c.url : undefined,
    link: !c.url ? (huddleWaits(ev) ? "Huddle makes the link once the plan is set (a fixed time, where, and invites out); it'll be here and in reminders." : "The host's agent is making the link; it'll be here and in reminders.") : canSee ? undefined : "Shown once you're going.",
  };
}

// ---------- open plans: where should we go? ----------

export interface WhereInput {
  /** "vote" (default), "host", or a friend's name: who settles it. */
  decide?: string;
  /** Pitches to start with: "sushi", "Kaze Sushi". */
  ideas?: string[];
  closesAt?: string;
}

export const wherePoll = (ev: EventRec) => ev.polls.find((p) => p.kind === "where" && !p.closed);
function actorName(db: DB, ev: EventRec, a: Actor) {
  if (a.startsWith("u:")) return db.users.find((u) => u.id === a.slice(2))?.name ?? "Someone";
  const g = ev.invites.find((i) => `g:${i.id}` === a);
  return g ? guestName(db, g) : "Guest";
}

function deciderWords(db: DB, ev: EventRec, p: Poll) {
  if (!p.decide || p.decide === "vote") return "everyone votes; the top pick wins when the vote closes";
  if (p.decide === "host") return `${firstName(userById(db, ev.hostId))} (the host) picks`;
  if (p.decide === "random") return "pitch away; Huddle picks one at random when it closes";
  if (p.decide === "straws") return p.drawn ? `${firstName(userById(db, p.drawn))} drew the short straw and picks` : "pitch and vote; when it closes Huddle draws straws and whoever's drawn picks";
  return `${firstName(userById(db, p.decide))} picks`;
}

/** Who settles a "where": a vote, the host, a friend by name, Huddle at random, or whoever draws the short straw. */
export function resolveDecider(db: DB, me: User, decide?: string) {
  const d = norm(decide ?? "");
  if (!d || d === "vote" || d === "everyone") return "vote";
  if (d === "host" || d === "me") return "host";
  if (["random", "lucky", "surprise", "roulette", "dice"].includes(d)) return "random";
  if (["straws", "draw straws", "short straw", "draw"].includes(d)) return "straws";
  return findFriend(db, me, decide!).id;
}

function cleanPlace(p?: Partial<PlaceIdea>): PlaceIdea | undefined {
  if (!p?.name?.trim()) return undefined;
  return {
    name: p.name.trim().slice(0, 80),
    address: p.address?.trim().slice(0, 160) || undefined,
    url: safeUrl(p.url, ["place"], "place link"),
    rating: p.rating !== undefined && p.rating >= 0 && p.rating <= 5 ? Math.round(p.rating * 10) / 10 : undefined,
    price: p.price?.trim().slice(0, 8) || undefined,
    cuisine: p.cuisine?.trim().slice(0, 40) || undefined,
    pin: keepPin(p.pin),
  };
}

function addOption(poll: Poll, by: Actor, byName: string, label: string, place?: PlaceIdea, why?: string) {
  const want = norm(place?.name ?? label);
  const have = poll.options.find((o) => norm(o.label) === want || (o.place && norm(o.place.name) === want));
  if (have) {
    if (place && !have.place) have.place = place;
    return have;
  }
  if (poll.options.filter((o) => o.by === by).length >= 3) fail("That's three pitches from you already; vote or veto the others instead.");
  if (poll.options.length >= 12) fail("There are already 12 pitches; vote for one of those.");
  const o: PollOption = { id: id("op"), label: (place?.name ?? label).trim().slice(0, 80), by, byName, why: why?.trim().slice(0, 140) || undefined, place, vetoes: [] };
  poll.options.push(o);
  return o;
}

export function openWhere(db: DB, ev: EventRec, me: User, p: WhereInput) {
  if (wherePoll(ev)) fail("There's already an open 'where' vote on this event.");
  const start = +new Date(ev.startsAt);
  const want = p.closesAt ? +new Date(p.closesAt) : Math.min(+new Date(ev.rsvpBy), start - HOUR);
  if (isNaN(want)) fail(`"${p.closesAt}" isn't a time I can read.`);
  const closesAt = new Date(Math.min(Math.max(want, Date.now() + 30 * 60_000), start)).toISOString();
  const poll: Poll = { id: id("pl"), q: "Where should we go?", kind: "where", multi: true, options: [], votes: {}, by: `u:${me.id}`, at: iso(), decide: resolveDecider(db, me, p.decide), closesAt };
  // Pitching something counts as backing it.
  for (const idea of p.ideas ?? []) if (idea.trim()) poll.votes[addOption(poll, `u:${me.id}`, me.name, idea).id] = [`u:${me.id}`];
  ev.polls.push(poll);
  ev.placeTbd = true;
  return poll;
}

/** Hosts and anyone still in the running (asked, maybe, going) can pitch and vote. */
function pitcher(ev: EventRec, me: User) {
  if (isHost(ev, me.id)) return;
  const g = guestOf(ev, me.id);
  if (!g || ["no", "declined", "expired"].includes(g.status)) fail("Only people on this plan can pitch.");
}

const pick = (poll: Poll, ref: string) => poll.options.find((o) => o.id === ref || norm(o.label) === norm(ref)) ?? fail(`No pitch called "${ref}".`);

export interface PitchInput {
  pollId?: string;
  pitch?: string;
  place?: Partial<PlaceIdea>;
  why?: string;
  vote?: string[];
  veto?: string[];
}

export function pitch(db: DB, ev: EventRec, me: User, p: PitchInput, url: PublicUrl) {
  pitcher(ev, me);
  const poll = (p.pollId ? ev.polls.find((x) => x.id === p.pollId && x.kind === "where") : wherePoll(ev)) ?? fail("There's no open 'where should we go' vote on this event. A host can start one with event_update placeTbd.");
  if (poll.closed) fail("Where to go is already decided.");
  const me_ = `u:${me.id}` as Actor;
  const place = cleanPlace(p.place);
  const added = p.pitch || place ? addOption(poll, me_, me.name, p.pitch ?? place!.name, place, p.why) : undefined;
  if (p.vote) for (const o of poll.options) poll.votes[o.id] = (poll.votes[o.id] ?? []).filter((x) => x !== me_);
  if (p.veto) for (const o of poll.options) o.vetoes = (o.vetoes ?? []).filter((x) => x !== me_);
  const back = new Set([...(p.vote ?? []).map((r) => pick(poll, r).id), ...(added ? [added.id] : [])]);
  for (const oid of back) {
    poll.votes[oid] = [...new Set([...(poll.votes[oid] ?? []), me_])];
    const o = poll.options.find((x) => x.id === oid)!;
    o.vetoes = (o.vetoes ?? []).filter((x) => x !== me_);
  }
  for (const r of p.veto ?? []) {
    const o = pick(poll, r);
    o.vetoes = [...new Set([...(o.vetoes ?? []), me_])];
    poll.votes[o.id] = (poll.votes[o.id] ?? []).filter((x) => x !== me_);
  }
  // The host and the decider hear the running tally (one item, replaced as it changes).
  const t = tally(db, ev, poll, me);
  const lead = t.options[0];
  for (const uid of new Set([...hostIds(ev), ...(poll.decide && !["vote", "host"].includes(poll.decide) ? [poll.decide] : [])]))
    if (uid !== me.id)
      queue(db, {
        userId: uid,
        key: `where:${poll.id}`,
        kind: "poll",
        urgent: false,
        title: `${ev.title}: where to go`,
        text: t.options.slice(0, 4).map((o) => `${o.label} (${o.votes}${o.vetoes ? `, ${o.vetoes} veto` : ""})`).join(", "),
        say: `${firstName(me)} weighed in on where to go for ${ev.title}${added ? ` and pitched ${added.label}` : ""}. ${lead ? `${lead.label} leads with ${lead.votes} vote${lead.votes === 1 ? "" : "s"}.` : ""}`,
        eventId: ev.id,
        fromId: me.id,
        data: { page: url(`/e/${ev.id}`), pollId: poll.id },
      });
  return { added: added?.label, ...t };
}

export function tally(db: DB, ev: EventRec, poll: Poll, me?: User) {
  const score = (o: PollOption) => (poll.votes[o.id]?.length ?? 0) - 2 * (o.vetoes?.length ?? 0);
  const order = [...poll.options].sort((a, b) => score(b) - score(a) || (poll.votes[b.id]?.length ?? 0) - (poll.votes[a.id]?.length ?? 0) || poll.options.indexOf(a) - poll.options.indexOf(b));
  const crewIds = [...hostIds(ev), ...ev.invites.filter((i) => i.userId && ["yes", "maybe", "pending"].includes(i.status)).map((i) => i.userId!)];
  const tz = me?.tz ?? ev.tz;
  const crew = [...new Set(crewIds)].map((uid) => userById(db, uid));
  const travel = whereTravel(crew.map((u) => ({ id: u.id, name: u.name, user: u })), order);
  return {
    pollId: poll.id,
    decides: deciderWords(db, ev, poll),
    closes: poll.closesAt ? fmt(poll.closesAt, tz) : undefined,
    closed: !!poll.closed,
    picked: poll.picked ? poll.options.find((o) => o.id === poll.picked)?.label : undefined,
    options: order.map((o) => ({
      id: o.id,
      label: o.label,
      place: o.place && { ...o.place, pin: undefined },
      travel: travel.byOption[o.id] && { longest: `${travel.byOption[o.id]!.longest} min`, trips: travel.byOption[o.id]!.trips.map((t) => `${t.name}: ${t.trip}`) },
      why: o.why,
      pitchedBy: o.byName,
      votes: poll.votes[o.id]?.length ?? 0,
      voters: (poll.votes[o.id] ?? []).map((a) => firstName({ name: actorName(db, ev, a) })),
      vetoes: o.vetoes?.length ?? 0,
      vetoedBy: (o.vetoes ?? []).map((a) => firstName({ name: actorName(db, ev, a) })),
      mine: me ? { voted: (poll.votes[o.id] ?? []).includes(`u:${me.id}`), vetoed: (o.vetoes ?? []).includes(`u:${me.id}`) } : undefined,
    })),
    // What a decider's agent needs to find a spot that works for everyone.
    // Rough trips from everyone's area: the pitch with the shortest longest trip, and a search around the middle.
    fairest: travel.fairest && `${travel.fairest.label}: nobody travels more than about ${travel.fairest.longest} min`,
    fairestId: travel.fairest?.id,
    middle: travel.middle,
    crew: crew.map((u) => {
      return { name: u.name, food: u.food, favouriteSpots: u.spots.slice(0, 5), area: liveLocation(u)?.area ?? u.homeArea };
    }),
    youCanPick: me ? canPick(ev, poll, me) : undefined,
  };
}

const canPick = (ev: EventRec, poll: Poll, me: User) => isHost(ev, me.id) || poll.decide === me.id || (poll.decide === "straws" && poll.drawn === me.id);

/** Settle where: a pitch, or a new place (a compromise the decider's agent found). */
export function pickWhere(db: DB, ev: EventRec, me: User | undefined, p: { pick?: string; place?: Partial<PlaceIdea>; pollId?: string }, url: PublicUrl, auto = "The vote picked") {
  const poll = (p.pollId ? ev.polls.find((x) => x.id === p.pollId && x.kind === "where") : wherePoll(ev)) ?? fail("There's no open 'where' vote on this event.");
  if (me && !canPick(ev, poll, me)) fail(`${deciderWords(db, ev, poll).replace(/^./, (c) => c.toUpperCase())}.`);
  const place = cleanPlace(p.place);
  const by = me ?? userById(db, ev.hostId);
  const opt = p.pick ? pick(poll, p.pick) : place ? addOption(poll, `u:${by.id}`, by.name, place.name, place) : fail("Say which pitch (pick) or give the place.");
  if (place && !opt.place) opt.place = place;
  poll.closed = true;
  poll.picked = opt.id;
  ev.placeTbd = undefined;
  const specific = opt.place && (opt.place.address || opt.place.url);
  ev.place = opt.place ? { name: opt.place.name, address: opt.place.address, url: opt.place.url, pin: keepPin(opt.place.pin) } : { name: opt.label };
  if (!specific) {
    const what = `Find a ${opt.label} spot that works for everyone (see the crew's areas and food in the tally) and set it with event_update place.`;
    if (!ev.bookings.some((b) => b.what === what)) ev.bookings.unshift({ id: id("bk"), what, when: "now", needsApproval: false, status: "todo" });
  }
  const how = me ? `${firstName(me)} picked` : auto;
  const line = `${how} ${opt.label} for ${ev.title}${specific ? "" : `; ${firstName(userById(db, ev.hostId))}'s agent is finding the exact spot`}.`;
  notifyGuests(db, ev, by, `where:${poll.id}:picked`, { title: `${ev.title}: it's ${opt.label}`, text: line, say: line });
  if (!me) queue(db, { userId: ev.hostId, key: `event:${ev.id}:where:${poll.id}:picked`, kind: "event", urgent: false, title: `${ev.title}: it's ${opt.label}`, text: line, say: specific ? line : `${line.replace(/; .*$/, ".")} Want me to find the exact spot and book it?`, eventId: ev.id, data: { page: url(`/e/${ev.id}`) } });
  ev.posts.push({ id: id("po"), by: `u:${by.id}`, name: by.name, kind: "update", text: `Where: ${opt.label}${opt.place?.address && ev.placeShown === "all" ? `, ${opt.place.address}` : ""}.`, at: iso(), replies: [], reactions: {} });
  ev.updatedAt = iso();
  settle(db, ev);
  return { picked: opt.label, place: ev.place };
}

/** Lazy clock: a "vote" closes itself; anyone else who decides gets a nudge when it's time. */
export function sweepWhere(db: DB, url: PublicUrl) {
  const t = Date.now();
  for (const ev of db.events) {
    if (!["draft", "inviting", "locked"].includes(ev.status)) continue;
    const poll = wherePoll(ev);
    if (!poll?.closesAt || t < +new Date(poll.closesAt)) continue;
    const t0 = tally(db, ev, poll);
    const top = t0.options[0];
    if ((!poll.decide || poll.decide === "vote") && top && top.votes > top.vetoes * 2) {
      pickWhere(db, ev, undefined, { pick: top.id }, url);
      continue;
    }
    if (poll.decide === "random") {
      // Anything nobody's vetoed more than voted for is in the hat.
      const hat = t0.options.filter((o) => o.vetoes <= o.votes);
      if (hat.length) {
        pickWhere(db, ev, undefined, { pick: drawOne(hat).id }, url, "Huddle drew");
        continue;
      }
    }
    if (poll.decide === "straws" && !poll.drawn) {
      const pool = goingMembers(db, ev);
      if (pool.length) {
        poll.drawn = drawOne(pool).id;
        const d = userById(db, poll.drawn);
        const line = `🎲 ${d.name} drew the short straw: they pick where for ${ev.title}`;
        if (ev.guestList !== "count") ev.posts.push({ id: id("po"), by: `u:${ev.hostId}`, name: "Huddle", kind: "update", text: `${line}.`, at: iso(), replies: [], reactions: {} });
        if (ev.guestList !== "count") notifyGuests(db, ev, userById(db, ev.hostId), `where:${poll.id}:straw`, { title: `${ev.title}: short straw`, text: `${line}.`, say: `${firstName(d)} drew the short straw and picks where for ${ev.title}.`, who: ["yes", "maybe"] });
      }
    }
    const who = poll.decide === "straws" ? (poll.drawn ?? ev.hostId) : !poll.decide || ["vote", "host", "random"].includes(poll.decide) ? ev.hostId : poll.decide;
    queue(db, {
      userId: who,
      key: `where:${poll.id}:due`,
      kind: "poll",
      urgent: true,
      title: `${ev.title}: time to pick where`,
      text: top ? `Top pitch: ${top.label} (${top.votes} votes).` : "No one pitched anything.",
      say: top ? `Time to pick where for ${ev.title}. ${top.label} is ahead with ${top.votes}. Go with it, or want me to find something that suits everyone?` : `No one pitched a spot for ${ev.title}. Want me to pick somewhere that suits everyone?`,
      eventId: ev.id,
      data: { pollId: poll.id, page: url(`/e/${ev.id}`) },
    });
  }
}

/** Times are said in each person's own zone; "your time" flags it when it isn't the host's. */
export function timeFor(ev: EventRec, at: string, u?: User) {
  const tz = u?.tz ?? ev.tz;
  return tz === ev.tz ? fmt(at, tz) : `${fmt(at, tz)} your time`;
}
