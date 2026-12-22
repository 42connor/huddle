// Huddle Premium: what it unlocks and the rules around it. No network here; the Stripe side is stripe.ts.
//   - charging for tickets (paid to the host's own Stripe account),
//   - custom invitations (their own image, colour and words),
//   - inviting more than LIMITS.freeInvites people to one plan.
// Premium belongs to the person, so it covers all of their linked accounts. A plan follows its main
// host. When Premium ends, nothing already made breaks: sold tickets, looks and invites stay.
import { fail, type DB, type EventRec, type Invite, type Sale, type User } from "./store.js";
import { iso, userById } from "./social.js";
import { LIMITS } from "./guard.js";
import { capOf, taken } from "./events.js";

/** Stripe's words for a subscription in good standing. past_due: a card failed and Stripe is still retrying it. */
export const GOOD = ["active", "trialing", "past_due"];
/** This person's accounts (the same rule as accounts.ts). */
export const sameperson = (db: DB, me: User) => db.users.filter((u) => u.id === me.id || (!!me.personId && u.personId === me.personId));
export const hasSub = (u: User) => !!u.premium?.sub && GOOD.includes(u.premium.status ?? "");
export const isPremium = (db: DB, me: User) => sameperson(db, me).some((u) => !!u.premium?.granted || hasSub(u) || LIMITS.owners.includes(u.id));
export const premiumUrl = () => `${LIMITS.site}/premium`;

export function needPremium(db: DB, hostId: string, what: string) {
  if (!isPremium(db, userById(db, hostId))) fail(`${what} is part of Huddle Premium: ${premiumUrl()}`);
}

// ---------- invites ----------

/** People the host asked by name or through waves. Anyone who came through the link isn't counted. */
export const askedCount = (ev: EventRec) => ev.invites.filter((i) => i.source !== "link").length;
export const inviteRoom = (db: DB, ev: EventRec) => (isPremium(db, userById(db, ev.hostId)) ? Infinity : Math.max(LIMITS.freeInvites - askedCount(ev), 0));

export function checkInvites(db: DB, ev: EventRec, before: number) {
  const n = askedCount(ev);
  if (n <= before || n <= LIMITS.freeInvites || isPremium(db, userById(db, ev.hostId))) return;
  const max = LIMITS.freeInvites;
  fail(`That's ${n} people, and a free account can invite ${max} to a plan. Nothing was sent. Pick ${max}${before ? "" : ` (guests: ${max})`}, share the page link, or go Premium: ${premiumUrl()}`);
}

// ---------- tickets ----------

/** Currencies with cents, so prices are always hundredths. A host's tickets are in their Stripe account's currency. */
export const CURRENCIES = ["usd", "aud", "cad", "gbp", "eur", "nzd"];
export const money = (cents: number, currency = "usd") =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase(), minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

export const paidSale = (ev: EventRec, g?: Invite): Sale | undefined => (g ? ev.sales?.find((s) => s.guestId === g.id && s.status === "paid") : undefined);
/** Going means paying first, unless the host let them in free. */
export const owes = (ev: EventRec, g: Invite) => !!ev.tickets && !g.comp && !paidSale(ev, g);
/** The join link and other things for people going: a maybe counts on a free plan, not on a ticketed one. */
export const isIn = (ev: EventRec, g?: Invite) => g?.status === "yes" || (g?.status === "maybe" && !ev.tickets);

const MIN_PRICE = 1;
const MAX_PRICE = 2000;

/** Set, change or drop the ticket price (in whole currency units, like 20 or 12.5). */
export function setTickets(db: DB, ev: EventRec, price: number | null) {
  const cents = Math.round((price ?? 0) * 100);
  if (cents === (ev.tickets?.price ?? 0)) return;
  const sold = ev.sales?.filter((s) => s.status === "paid").length ?? 0;
  if (!cents) {
    if (sold) fail(`${sold} ticket${sold === 1 ? " is" : "s are"} already paid for. Refund ${sold === 1 ? "it" : "them"} before making this free.`);
    ev.tickets = undefined;
    for (const g of ev.invites.filter((i) => i.status === "unpaid")) {
      g.holdUntil = undefined;
      g.status = taken(ev, g) + 1 + g.plusOnes > capOf(ev) ? "waitlist" : "yes";
    }
    return;
  }
  needPremium(db, ev.hostId, "Charging for tickets");
  if (cents < MIN_PRICE * 100 || cents > MAX_PRICE * 100) fail(`Tickets can be ${MIN_PRICE} to ${MAX_PRICE} each.`);
  const pay = userById(db, ev.hostId).payouts;
  if (!pay?.ready) fail(`Set up where the ticket money goes first (a few minutes with Stripe): ${LIMITS.site}/me#payouts`);
  // Whoever said yes while it was free keeps their spot.
  if (!ev.tickets) for (const g of ev.invites) if (g.status === "yes") g.comp = true;
  ev.tickets = { price: cents, currency: CURRENCIES.includes(pay!.currency ?? "") ? pay!.currency! : "usd" };
}

/** The guest's ticket goes back to them. stripe.ts makes the refund right after. */
export function refundSale(s: Sale) {
  if (s.status === "paid") (s.status = "refund_due"), (s.retryAt = undefined);
}
export function refundAll(ev: EventRec) {
  const list = ev.sales?.filter((s) => s.status === "paid") ?? [];
  list.forEach(refundSale);
  return list.length;
}

/** What an agent sees about tickets: the takings for hosts, their own ticket for a guest. */
export function ticketsView(ev: EventRec, host: boolean, g: Invite | undefined, payPage: string) {
  if (!ev.tickets && !ev.sales?.length) return undefined;
  const cur = ev.tickets?.currency ?? ev.sales![0].currency;
  const price = ev.tickets ? money(ev.tickets.price, cur) : "free now";
  if (host) {
    const t = takings(ev);
    return { price, sold: t.sold, takings: t.total, notPaidYet: t.unpaid, refunded: t.refunded || undefined, refundsStuck: t.stuck || undefined };
  }
  const paid = paidSale(ev, g);
  return { price, yours: paid ? `paid ${money(paid.amount, paid.currency)}` : g?.comp ? "free, from the host" : g?.status === "unpaid" ? "not paid yet: your person pays on the page" : undefined, ...(g?.status === "unpaid" ? { payPage } : {}) };
}
export function takings(ev: EventRec) {
  const paid = ev.sales?.filter((s) => s.status === "paid") ?? [];
  const cur = paid[0]?.currency ?? ev.tickets?.currency;
  return {
    sold: paid.reduce((n, s) => n + s.qty, 0),
    total: money(paid.filter((s) => s.currency === cur).reduce((n, s) => n + s.amount, 0), cur),
    unpaid: ev.invites.filter((i) => i.status === "unpaid").length,
    refunded: ev.sales?.filter((s) => s.status === "refunded").length ?? 0,
    stuck: ev.sales?.filter((s) => s.status === "refund_due" && s.error).length ?? 0,
  };
}

// ---------- custom invitations ----------

export function setLook(db: DB, ev: EventRec, p: { color?: string; words?: string } | null) {
  const was = ev.look ?? {};
  const color = p === null ? undefined : p.color === undefined ? was.color : p.color.trim().toLowerCase() || undefined;
  const words = p === null ? undefined : p.words === undefined ? was.words : p.words.trim().slice(0, 280) || undefined;
  if (color && !/^#[0-9a-f]{6}$/.test(color)) fail("Give the colour as a hex code, like #1f6f54.");
  if ((color && color !== was.color) || (words && words !== was.words)) needPremium(db, ev.hostId, "A custom invitation");
  ev.look = color || words ? { color, words } : undefined;
}

/** Owners can give someone Premium, or take back what they gave. A paid subscription isn't touched. */
export function grantPremium(u: User, on: boolean) {
  u.premium = { ...u.premium, granted: on ? (u.premium?.granted ?? iso()) : undefined };
  if (!u.premium.granted && !u.premium.sub && !u.premium.customer) u.premium = undefined;
}
