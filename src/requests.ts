// Join requests: the host decides each one, with more to go on as the event gets bigger,
// and some spots stay open for new faces so a big event isn't only people who already know each other.
// There is deliberately no rule-based approve or decline (by school, job, who someone knows): it's the host's call, one person at a time.
import type { DB, EventRec, Invite, User } from "./store.js";
import { areFriends, firstName, userById } from "./social.js";
import { capOf, heads, hostIds } from "./events.js";
import { sharedEvents } from "./met.js";

const metAt = (db: DB, host: User, u: User) => {
  const m = sharedEvents(db, host, u).slice(0, 2).map((x) => x.label);
  return m.length ? m : undefined;
};

/** From this many spots, request cards carry the fuller profile and spots are held for new faces by default. */
export const BIG = 15;

/** First names of the hosts and people going that this person is friends with on Huddle. */
export function knows(db: DB, ev: EventRec, g: Invite): string[] {
  if (!g.userId) return [];
  const there = [...hostIds(ev), ...ev.invites.filter((i) => i.status === "yes" && i.userId && i !== g).map((i) => i.userId!)];
  return [...new Set(there)].filter((x) => x !== g.userId && areFriends(db, x, g.userId!)).map((x) => firstName(userById(db, x)));
}

/** Doesn't know anyone there yet. */
export const isNewFace = (db: DB, ev: EventRec, g: Invite) => knows(db, ev, g).length === 0;

/** Spots held for new faces: what the host set, or about 1 in 5 on a big approval event. */
export const heldFor = (ev: EventRec) => ev.newFaces ?? (ev.approval && capOf(ev) >= BIG ? Math.ceil(capOf(ev) / 5) : 0);

/** Held spots not yet taken by a new face. */
export function heldLeft(ev: EventRec) {
  const taken = ev.invites.filter((i) => i.status === "yes" && i.newFace).reduce((n, i) => n + 1 + i.plusOnes, 0);
  return Math.max(heldFor(ev) - taken, 0);
}

/** Would approving this person take a spot held for new faces? Returns the reason if so. */
export function heldBack(db: DB, ev: EventRec, g: Invite) {
  if (isNewFace(db, ev, g)) return undefined;
  const left = heldLeft(ev);
  if (!left || heads(ev) + 1 + g.plusOnes <= capOf(ev) - left) return undefined;
  return `The other spots are taken; the last ${left} ${left === 1 ? "is" : "are"} held for new faces (people who don't know anyone there yet).`;
}

/** What the host gets to decide with. Small events: who they are and who they know. Big ones: their profile too.
 *  Guests without an account: only their name for agents (their words stay on the page, for the host's own eyes). */
export function requestCard(db: DB, ev: EventRec, g: Invite, forAgent = true) {
  const u = g.userId ? userById(db, g.userId) : undefined;
  const host = userById(db, ev.hostId);
  const k = knows(db, ev, g);
  const big = capOf(ev) >= BIG;
  const q = new Map(ev.questions.map((x) => [x.id, x.q]));
  const words = u || !forAgent;
  const common = u ? u.interests.filter((i) => host.interests.some((h) => h.toLowerCase() === i.toLowerCase())) : [];
  return {
    guestId: g.id,
    name: u?.name ?? g.name ?? "Guest",
    profile: u ? `@${u.username}` : undefined,
    plusOnes: g.plusOnes || undefined,
    newFace: k.length === 0,
    knows: k.length ? k : undefined,
    // Context only, never a filter; absent (not "none") when they haven't met, so new faces don't look worse.
    metAt: u ? metAt(db, host, u) : undefined,
    answers: words && Object.keys(g.answers).length ? Object.fromEntries(Object.entries(g.answers).map(([id, v]) => [q.get(id) ?? id, v])) : undefined,
    note: words ? g.note : undefined,
    bio: u?.bio,
    ...(big && u
      ? {
          job: u.job,
          area: u.homeArea,
          interests: u.interests.slice(0, 6),
          inCommon: common.length ? common : undefined,
          vibe: u.vibe,
          prompts: u.prompts.slice(0, 3),
          onHuddleSince: u.createdAt.slice(0, 7),
        }
      : {}),
  };
}

/** One line a host's agent can say about a request. */
export function cardSay(db: DB, ev: EventRec, g: Invite) {
  const c = requestCard(db, ev, g);
  const first = c.name.split(" ")[0];
  return [
    `${c.name} wants to come to ${ev.title}${c.plusOnes ? ` (+${c.plusOnes})` : ""}.`,
    c.knows ? `Knows ${c.knows.join(", ")}.` : "A new face: doesn't know anyone there yet.",
    c.metAt?.length ? `You were both at ${c.metAt[0]}.` : "",
    c.bio ? `"${c.bio}"` : "",
    "interests" in c && c.interests?.length ? `Into ${c.interests.slice(0, 4).join(", ")}${c.inCommon ? `; you both like ${c.inCommon[0]}` : ""}.` : "",
    `Let ${first} in?`,
  ].filter(Boolean).join(" ");
}

/** For the host: who's asking, in the order they asked, and how the held spots stand. */
export function requestSummary(db: DB, ev: EventRec) {
  const asking = ev.invites.filter((i) => i.status === "requested");
  const fresh = asking.filter((g) => isNewFace(db, ev, g)).length;
  const held = heldFor(ev);
  return {
    asking: asking.length,
    newFaces: fresh,
    heldForNewFaces: held || undefined,
    heldLeft: held ? heldLeft(ev) : undefined,
    say: asking.length ? `${asking.length} asking to come${fresh ? ` (${fresh} new face${fresh === 1 ? "" : "s"})` : ""}.${held ? ` ${heldLeft(ev)} of ${held} spots held for new faces still open.` : ""}` : "No one waiting.",
  };
}
