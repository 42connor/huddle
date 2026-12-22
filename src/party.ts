// The event page's social life, Partiful-style: the activity wall (posts, replies, reactions),
// host text blasts, polls (including "which date works?"), a bring list, shared photos, chip-in,
// check-in at the door, and approving people who asked to come. Members act as `u:<id>`; guests
// who came through the link without an account act as `g:<inviteId>`.
import { fail, id, type Actor, type DB, type EventRec, type Invite, type Poll, type User } from "./store.js";
import { heldBack, isNewFace, requestCard } from "./requests.js";
import { DAYS, dayIdx, firstName, iso, norm, queue, userById } from "./social.js";
import { postBudget } from "./guard.js";
import { money, owes, paidSale, refundSale } from "./premium.js";
import { actorOf, capOf, fmt, guestName, guestOf, holdFor, taken, hostIds, isHost, notifyGuests, promote, settle, type PublicUrl } from "./events.js";

export const REACTIONS = ["❤️", "🔥", "😂", "🙌", "👀", "🎉"];

/** Someone acting on an event page: a member (maybe also a guest on it), or a link guest. */
export interface Who {
  user?: User;
  guest?: Invite;
}

export function actor(ev: EventRec, w: Who) {
  const guest = w.guest ?? (w.user ? guestOf(ev, w.user.id) : undefined);
  if (w.user) return { actor: `u:${w.user.id}` as Actor, name: w.user.name, host: isHost(ev, w.user.id), guest };
  if (guest) return { actor: actorOf(guest), name: guest.name ?? "Guest", host: false, guest };
  return fail("RSVP first so people know who you are.");
}

/** Hosts and anyone on the guest list (except people the host turned away) can join in. */
function participant(ev: EventRec, w: Who) {
  const a = actor(ev, w);
  if (!a.host && (!a.guest || a.guest.status === "declined")) fail("RSVP first to join in.");
  return a;
}

const clean = (s: string, max: number, what = "message") => s.trim().slice(0, max) || fail(`The ${what} is empty.`);
const post = (ev: EventRec, postId: string) => ev.posts.find((p) => p.id === postId) ?? fail("That post is gone.");

// ---------- wall ----------

export function addPost(db: DB, ev: EventRec, w: Who, text: string, url: PublicUrl) {
  const a = participant(ev, w);
  postBudget(ev.posts, a.actor);
  const p = { id: id("po"), by: a.actor, name: a.name, kind: "post" as const, text: clean(text, 1000), at: iso(), replies: [], reactions: {} };
  ev.posts.push(p);
  // Words only reach an agent from people in someone's circle. A guest who came through the link
  // without an account is announced, and their words stay on the page for the host to read.
  const said = w.user ? `: "${p.text.slice(0, 200)}"` : ". It's on the page.";
  for (const h of hostIds(ev).filter((h) => `u:${h}` !== a.actor))
    queue(db, { userId: h, key: `wall:${p.id}`, kind: "wall", urgent: false, title: `${a.name} posted on ${ev.title}`, text: w.user ? p.text : "(on the page)", say: `${firstName({ name: a.name })} posted on ${ev.title}${said}`, eventId: ev.id, fromId: w.user?.id, fromAgent: true, data: { postId: p.id, page: url(`/e/${ev.id}`) } });
  return p;
}

/** A host's text blast: on the page, and straight into the briefing of everyone it's for. */
export function blast(db: DB, ev: EventRec, me: User, text: string, audience: "all" | "going" | "maybe" | "invited" = "going") {
  if (!isHost(ev, me.id)) fail("Only a host can send a blast.");
  const body = clean(text, 500);
  const p = { id: id("po"), by: `u:${me.id}`, name: me.name, kind: "blast" as const, text: body, audience, at: iso(), replies: [], reactions: {} };
  ev.posts.push(p);
  const who = audience === "going" ? (["yes"] as const) : audience === "maybe" ? (["maybe"] as const) : audience === "invited" ? (["pending"] as const) : (["yes", "maybe", "pending", "waitlist"] as const);
  notifyGuests(db, ev, me, `blast:${p.id}`, { title: `${firstName(me)} about ${ev.title}`, text: body, say: `${firstName(me)} sent an update about ${ev.title}: "${body}"`, fromAgent: true, urgent: +new Date(ev.startsAt) - Date.now() < 3 * 3_600_000, who: [...who] });
  const reached = ev.invites.filter((i) => (who as readonly string[]).includes(i.status));
  return { post: p, members: reached.filter((i) => i.userId).length, pageOnly: reached.filter((i) => !i.userId).length };
}

export function reply(db: DB, ev: EventRec, w: Who, postId: string, text: string, url: PublicUrl) {
  const a = participant(ev, w);
  const p = post(ev, postId);
  postBudget([...ev.posts, ...ev.posts.flatMap((x) => x.replies)], a.actor);
  const r = { id: id("re"), by: a.actor, name: a.name, text: clean(text, 500), at: iso() };
  p.replies.push(r);
  const to = p.by.startsWith("u:") ? p.by.slice(2) : undefined;
  if (to && p.by !== a.actor)
    queue(db, { userId: to, key: `wall:${r.id}`, kind: "wall", urgent: false, title: `${a.name} replied on ${ev.title}`, text: w.user ? r.text : "(on the page)", say: `${firstName({ name: a.name })} replied to you on ${ev.title}${w.user ? `: "${r.text.slice(0, 200)}"` : ". It's on the page."}`, eventId: ev.id, fromId: w.user?.id, fromAgent: true, data: { postId: p.id, page: url(`/e/${ev.id}`) } });
  return r;
}

export function react(ev: EventRec, w: Who, postId: string, emoji: string) {
  const a = participant(ev, w);
  if (!REACTIONS.includes(emoji)) fail(`Reactions: ${REACTIONS.join(" ")}`);
  const p = post(ev, postId);
  const list = (p.reactions[emoji] ??= []);
  if (list.includes(a.actor)) p.reactions[emoji] = list.filter((x) => x !== a.actor);
  else list.push(a.actor);
  if (!p.reactions[emoji].length) delete p.reactions[emoji];
  return p.reactions;
}

export function deletePost(ev: EventRec, w: Who, postId: string) {
  const a = actor(ev, w);
  const p = post(ev, postId);
  if (p.by !== a.actor && !a.host) fail("You can only delete your own posts.");
  ev.posts = ev.posts.filter((x) => x !== p);
}

// ---------- polls ----------

const dayOf = (at: string, tz: string) => DAYS[dayIdx(at, tz)];

/** What a member's rules say about a date poll: which options land on their busy days. */
export function pollAdvice(db: DB, ev: EventRec, poll: Poll, u: User) {
  if (poll.kind !== "date") return undefined;
  const busy = u.rules.busyDays.map(norm);
  const ok = poll.options.filter((o) => o.at && !busy.includes(norm(dayOf(o.at, ev.tz))));
  const clash = poll.options.filter((o) => o.at && busy.includes(norm(dayOf(o.at, ev.tz))));
  return { suggest: ok.map((o) => o.id), why: clash.length ? `${clash.map((o) => o.label).join(", ")} ${clash.length === 1 ? "is" : "are"} on a day they keep busy.` : "None clash with their busy days.", mayVoteAlone: u.rules.autonomy === "auto" };
}

export function createPoll(db: DB, ev: EventRec, me: User, p: { q?: string; options: string[]; multi?: boolean; kind?: "date" | "choice" }, url: PublicUrl) {
  if (!isHost(ev, me.id)) fail("Only a host can start a poll.");
  const kind = p.kind ?? "choice";
  const opts = p.options.map((o) => o.trim()).filter(Boolean).slice(0, 8);
  if (opts.length < 2) fail("A poll needs at least two options.");
  const options = opts.map((o) => {
    if (kind !== "date") return { id: id("op"), label: o.slice(0, 80) };
    const d = new Date(o);
    if (isNaN(+d)) fail(`"${o}" isn't a date I can read (use ISO).`);
    return { id: id("op"), label: fmt(d.toISOString(), ev.tz), at: d.toISOString() };
  });
  const poll: Poll = { id: id("pl"), q: (p.q?.trim() || (kind === "date" ? "Which date works?" : "")).slice(0, 140) || fail("What's the question?"), kind, multi: p.multi ?? kind === "date", options, votes: {}, by: `u:${me.id}`, at: iso() };
  ev.polls.push(poll);
  if (kind === "date") ev.dateTbd = true;
  for (const i of ev.invites.filter((x) => x.userId && ["yes", "maybe", "pending", "waitlist"].includes(x.status))) {
    const u = userById(db, i.userId!);
    const adv = pollAdvice(db, ev, poll, u);
    queue(db, {
      userId: u.id,
      key: `poll:${poll.id}`,
      kind: "poll",
      urgent: false,
      title: `${firstName(me)} asks: ${poll.q}`,
      text: `${ev.title}: ${options.map((o) => o.label).join(" / ")}`,
      say: `${firstName(me)} wants a vote for ${ev.title}: ${poll.q} ${options.map((o) => o.label).join(", ")}.${adv && adv.suggest.length < options.length ? ` ${adv.why.replace("they keep", "you keep")} Want me to vote for the rest?` : " Which works for you?"}`,
      eventId: ev.id,
      fromId: me.id,
      data: { pollId: poll.id, options, advice: adv, voteWith: `event_poll(eventId: "${ev.id}", action: "vote", pollId: "${poll.id}", optionIds: [...])`, page: url(`/i/${i.token}`) },
    });
  }
  return poll;
}

const pollOf = (ev: EventRec, pollId: string) => ev.polls.find((p) => p.id === pollId) ?? fail("No such poll.");

export function vote(ev: EventRec, w: Who, pollId: string, optionIds: string[]) {
  const a = participant(ev, w);
  const poll = pollOf(ev, pollId);
  if (poll.closed) fail("That poll is closed.");
  const ids = [...new Set(optionIds)].filter((o) => poll.options.some((x) => x.id === o || norm(x.label) === norm(o)));
  const chosen = ids.map((o) => poll.options.find((x) => x.id === o || norm(x.label) === norm(o))!.id);
  if (!poll.multi && chosen.length > 1) fail("Pick one.");
  for (const o of poll.options) poll.votes[o.id] = (poll.votes[o.id] ?? []).filter((x) => x !== a.actor);
  for (const o of chosen) poll.votes[o].push(a.actor);
  return poll;
}

/** The host settles a date poll: the event moves to that date and everyone hears. */
export function pickOption(db: DB, ev: EventRec, me: User, pollId: string, optionId: string) {
  if (!isHost(ev, me.id)) fail("Only a host can pick.");
  const poll = pollOf(ev, pollId);
  const opt = poll.options.find((o) => o.id === optionId || norm(o.label) === norm(optionId)) ?? fail("No such option.");
  poll.closed = true;
  poll.picked = opt.id;
  if (poll.kind === "date" && opt.at) {
    const len = ev.endsAt ? +new Date(ev.endsAt) - +new Date(ev.startsAt) : undefined;
    ev.startsAt = opt.at;
    if (len) ev.endsAt = new Date(+new Date(opt.at) + len).toISOString();
    ev.dateTbd = ev.polls.some((p) => p.kind === "date" && !p.closed) || undefined;
    const lead = +new Date(opt.at) - Date.now();
    ev.rsvpBy = new Date(+new Date(opt.at) - Math.min(24 * 3_600_000, lead / 2)).toISOString();
    ev.reminded = [];
  }
  notifyGuests(db, ev, me, `poll:${poll.id}:picked`, { title: `${ev.title}: ${poll.kind === "date" ? "date's set" : poll.q}`, text: `${opt.label}`, say: poll.kind === "date" ? `${ev.title} is set for ${opt.label}.` : `${firstName(me)} picked "${opt.label}" for ${ev.title}.` });
  ev.posts.push({ id: id("po"), by: `u:${me.id}`, name: me.name, kind: "update", text: poll.kind === "date" ? `It's ${opt.label}.` : `${poll.q} ${opt.label}.`, at: iso(), replies: [], reactions: {} });
  settle(db, ev);
  return { poll, option: opt };
}

export function closePoll(ev: EventRec, me: User, pollId: string) {
  if (!isHost(ev, me.id)) fail("Only a host can close a poll.");
  pollOf(ev, pollId).closed = true;
}

// ---------- bring list ----------

export function addBring(ev: EventRec, w: Who, items: string[]) {
  const a = participant(ev, w);
  const added = items.map((x) => x.trim().slice(0, 60)).filter(Boolean).slice(0, 20).map((what) => ({ id: id("br"), what }));
  if (ev.bring.length + added.length > 60) fail("The bring list is full.");
  ev.bring.push(...added);
  return { added, by: a.name };
}

export function claimBring(ev: EventRec, w: Who, itemId: string, claim = true) {
  const a = participant(ev, w);
  const it = ev.bring.find((b) => b.id === itemId || norm(b.what) === norm(itemId)) ?? fail("That's not on the list.");
  if (claim) {
    if (it.by && it.by !== a.actor) fail(`${it.byName} is already bringing that.`);
    (it.by = a.actor), (it.byName = a.name);
  } else {
    if (it.by !== a.actor && !a.host) fail("That's someone else's.");
    (it.by = undefined), (it.byName = undefined);
  }
  return it;
}

export function removeBring(ev: EventRec, w: Who, itemId: string) {
  const a = actor(ev, w);
  if (!a.host) fail("Only a host can take things off the list.");
  ev.bring = ev.bring.filter((b) => b.id !== itemId);
}

// ---------- photos ----------

export function addPhoto(db: DB, ev: EventRec, w: Who, blobId: string) {
  const a = participant(ev, w);
  if (ev.photos.length >= 300) fail("The album is full.");
  ev.photos.push({ id: blobId, by: a.actor, name: a.name, at: iso() });
  const recent = ev.posts.at(-1);
  if (recent?.kind === "photo" && recent.by === a.actor && Date.now() - +new Date(recent.at) < 10 * 60_000) recent.text = `${a.name} added photos`;
  else ev.posts.push({ id: id("po"), by: a.actor, name: a.name, kind: "photo", text: `${a.name} added a photo`, photoId: blobId, at: iso(), replies: [], reactions: {} });
}

export function deletePhoto(ev: EventRec, w: Who, photoId: string) {
  const a = actor(ev, w);
  const ph = ev.photos.find((p) => p.id === photoId) ?? fail("No such photo.");
  if (ph.by !== a.actor && !a.host) fail("You can only remove your own photos.");
  ev.photos = ev.photos.filter((p) => p !== ph);
  ev.posts = ev.posts.filter((p) => p.photoId !== photoId);
}

// ---------- chip in ----------

/** Honor system: the guest says they paid; Huddle never touches money. */
export function markPaid(ev: EventRec, w: Who, paid = true) {
  const g = actor(ev, w).guest ?? fail("RSVP first.");
  g.paidAt = paid ? iso() : undefined;
}

export function chipInLinks(ev: EventRec) {
  const c = ev.chipIn;
  if (!c) return [];
  const amt = c.amount ? String(c.amount) : "";
  const note = encodeURIComponent(ev.title);
  return [
    c.venmo && { label: "Venmo", href: `https://venmo.com/${encodeURIComponent(c.venmo)}?txn=pay${amt ? `&amount=${amt}` : ""}&note=${note}` },
    c.cashapp && { label: "Cash App", href: `https://cash.app/$${encodeURIComponent(c.cashapp)}${amt ? `/${amt}` : ""}` },
    c.paypal && { label: "PayPal", href: `https://paypal.me/${encodeURIComponent(c.paypal)}${amt ? `/${amt}` : ""}` },
  ].filter(Boolean) as Array<{ label: string; href: string }>;
}

// ---------- the guest list, for hosts ----------

export type GuestAction = "approve" | "decline" | "remove" | "checkin" | "uncheckin" | "going" | "waitlist" | "refund";

export function guestAction(db: DB, ev: EventRec, me: User, guestId: string, action: GuestAction, url: PublicUrl) {
  if (!isHost(ev, me.id)) fail("Only a host can do that.");
  const g = ev.invites.find((i) => i.id === guestId || i.token === guestId) ?? fail("No such guest.");
  const name = guestName(db, g);
  const tell = (say: string, title: string) => g.userId && queue(db, { userId: g.userId, key: `event:${ev.id}:${action}`, kind: "event", urgent: false, title, text: say, say, eventId: ev.id, fromId: me.id, data: { page: url(`/i/${g.token}`) } });
  switch (action) {
    case "approve": {
      if (g.status !== "requested") fail(`${name} isn't waiting for approval.`);
      const want = g.wants ?? "yes";
      const held = want === "yes" ? heldBack(db, ev, g) : undefined;
      if (held) fail(`${held} Let in a new face, put ${name} on the waitlist, or change newFaces with event_update.`);
      g.newFace = isNewFace(db, ev, g) || undefined;
      g.status = want === "yes" && taken(ev) + 1 + g.plusOnes > capOf(ev) ? (ev.waitlist ? "waitlist" : fail("It's full. Raise the capacity first.")) : want;
      if (g.status === "yes" && owes(ev, g)) {
        g.status = "unpaid";
        g.holdUntil = holdFor(ev);
        tell(`${firstName(me)} approved you for ${ev.title}! It's ${money(ev.tickets!.price, ev.tickets!.currency)}, and your spot is yours once the ticket's paid: ${url(`/i/${g.token}`)}`, `Approved: ${ev.title}`);
        break;
      }
      tell(g.status === "waitlist" ? `${firstName(me)} approved you for ${ev.title}, but it's full, so you're on the waitlist.` : `You're in for ${ev.title}! ${firstName(me)} approved you.`, `Approved: ${ev.title}`);
      break;
    }
    case "decline":
      if (paidSale(ev, g)) refundSale(paidSale(ev, g)!);
      g.status = "declined";
      break;
    case "refund":
      refundSale(paidSale(ev, g) ?? fail(`${name} has no paid ticket to refund.`));
      g.status = "no";
      tell(`${firstName(me)} refunded your ticket for ${ev.title}. The money goes back to the card you used, usually within 5 to 10 days.`, `Refunded: ${ev.title}`);
      break;
    case "remove":
      if (paidSale(ev, g)) refundSale(paidSale(ev, g)!);
      ev.invites = ev.invites.filter((i) => i !== g);
      ev.posts = ev.posts.filter((p) => !(p.kind === "rsvp" && p.by === actorOf(g)));
      if (g.userId) ev.shortlist = ev.shortlist.filter((x) => x !== g.userId);
      promote(db, ev, url);
      return { name, status: "removed" };
    case "checkin":
      g.checkedInAt = iso();
      break;
    case "uncheckin":
      g.checkedInAt = undefined;
      break;
    case "going":
      g.status = "yes"; // a host can squeeze someone in over capacity
      if (owes(ev, g)) g.comp = true;
      g.holdUntil = undefined;
      tell(`${firstName(me)} put you on the list for ${ev.title}. You're going!`, `You're going: ${ev.title}`);
      break;
    case "waitlist":
      g.status = "waitlist";
      break;
  }
  if (action === "decline" || action === "refund") promote(db, ev, url);
  ev.updatedAt = iso();
  return { name, status: g.status, checkedIn: !!g.checkedInAt };
}

/** Everyone on the event, for a host: status, +1s, answers, contact, paid, checked in. */
export function guestList(db: DB, ev: EventRec) {
  const q = new Map(ev.questions.map((x) => [x.id, x.q]));
  return ev.invites.map((g) => ({
    guestId: g.id,
    name: guestName(db, g),
    member: g.userId ? `@${userById(db, g.userId).username}` : undefined,
    status: g.status,
    plusOnes: g.plusOnes || undefined,
    via: g.source,
    // Guests without an account: their words stay on the page for the host, not in agents' hands.
    answers: g.userId ? Object.fromEntries(Object.entries(g.answers).map(([k, v]) => [q.get(k) ?? k, v])) : undefined,
    note: g.userId ? g.note : undefined,
    contact: g.contact,
    paid: !!g.paidAt || !!paidSale(ev, g),
    ticket: ev.tickets ? ((s) => (s ? `paid ${money(s.amount, s.currency)}` : g.comp ? "free, from the host" : g.status === "unpaid" ? "not paid yet" : undefined))(paidSale(ev, g)) : undefined,
    checkedIn: !!g.checkedInAt,
    newFace: g.newFace || undefined,
    ...(g.status === "requested" ? { card: requestCard(db, ev, g) } : {}),
  }));
}
