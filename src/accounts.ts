// One person, up to three accounts: one for work and two personal, each with its own profile, friends
// and plans. Signing in to one (or holding one agent link) reaches them all. Friends never see that two
// accounts belong to the same person. Joining two existing accounts takes a browser signed in to both.
import { fail, id, type DB, type User } from "./store.js";
import { createUser, findFriend, friendship } from "./social.js";
import { guestOf, isHost } from "./events.js";

export type AccountKind = "work" | "personal";
export const ACCOUNT_LIMITS: Record<AccountKind, number> = { work: 1, personal: 2 };
export const kindOf = (u: User): AccountKind => u.accountKind ?? "personal";

/** All of this person's accounts, the given one first. */
export const linked = (db: DB, me: User): User[] => (me.personId ? [me, ...db.users.filter((u) => u.id !== me.id && u.personId === me.personId)] : [me]);

function checkRoom(list: User[]) {
  for (const k of ["work", "personal"] as const)
    if (list.filter((u) => kindOf(u) === k).length > ACCOUNT_LIMITS[k])
      fail(k === "work" ? "You can have one work account." : "You can have two personal accounts. Make one of them your work account first.");
}
/** Things that belong to the person, not the account: their time zone and whether their agent listens. */
function share(list: User[]) {
  const tz = list.find((u) => u.tz)?.tz;
  const listening = list.find((u) => u.listening)?.listening;
  for (const u of list) (u.tz = tz), (u.listening = listening && { ...listening });
}

export function linkAccounts(db: DB, a: User, b: User) {
  const all = [...new Set([...linked(db, a), ...linked(db, b)])];
  checkRoom(all);
  const pid = a.personId ?? b.personId ?? id("p");
  for (const u of all) u.personId = pid;
  share(all);
}

export function addAccount(db: DB, me: User, p: { kind: AccountKind; name?: string; username?: string }) {
  if (linked(db, me).filter((u) => kindOf(u) === p.kind).length >= ACCOUNT_LIMITS[p.kind])
    fail(p.kind === "work" ? "You already have a work account." : "You already have two personal accounts.");
  const { user } = createUser(db, { name: p.name?.trim() || me.name, username: p.username?.trim() || undefined, agentName: me.agent.name, agentPlatform: me.agent.platform });
  user.accountKind = p.kind;
  linkAccounts(db, me, user);
  return user;
}

export function setKind(db: DB, me: User, kind: AccountKind) {
  const was = me.accountKind;
  me.accountKind = kind;
  try {
    checkRoom(linked(db, me));
  } catch (e) {
    me.accountKind = was;
    throw e;
  }
}

/** Take this account out, on its own again. */
export function unlinkAccount(db: DB, me: User) {
  const rest = linked(db, me).slice(1);
  me.personId = me.listening = undefined;
  if (rest.length === 1) rest[0].personId = undefined;
}

/** The account that's on this event: the current one if it is, else the person's other one that is. */
export function accountOn(db: DB, me: User, eventId?: string): User {
  const ev = me.personId && eventId ? db.events.find((e) => e.id === eventId) : undefined;
  if (!ev) return me;
  const all = linked(db, me);
  // Not on it yet (a friend's open plan): the account that's friends with the host.
  return all.find((u) => isHost(ev, u.id) || guestOf(ev, u.id)) ?? all.find((u) => friendship(db, u.id, ev.hostId)) ?? me;
}

/** Which account a tool call is for: the one named, else the one the event, message or friend belongs to. */
export function accountFor(db: DB, me: User, a: { account?: string; eventId?: string; replyTo?: string; friend?: string; team?: boolean }): User {
  const all = linked(db, me);
  if (all.length === 1) return me;
  if (a.account) {
    const want = a.account.trim().replace(/^@/, "").toLowerCase();
    return all.find((u) => u.username === want) ?? (want === "work" ? all.find((u) => kindOf(u) === "work") : undefined) ?? fail(`Your person's accounts are ${all.map((u) => `@${u.username}`).join(", ")}.`);
  }
  if (a.eventId) return accountOn(db, me, a.eventId);
  if (a.team && !me.team) return all.find((u) => kindOf(u) === "work") ?? me;
  if (a.replyTo) {
    const x = db.inbox.find((i) => i.id === a.replyTo);
    return all.find((u) => u.id === x?.userId) ?? me;
  }
  if (a.friend)
    for (const u of all)
      try {
        if (findFriend(db, u, a.friend)) return u;
      } catch {
        /* not a friend on this one */
      }
  return me;
}

export const accountView = (u: User, current: boolean) => ({ account: `@${u.username}`, name: u.name, kind: kindOf(u), ...(current ? { default: true } : {}) });
