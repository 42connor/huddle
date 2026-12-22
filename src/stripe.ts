// Money, all of it on Stripe's own pages. Huddle never sees a card and never holds a guest's money:
//   - Premium is a monthly subscription to Huddle (Stripe Checkout + Stripe's billing portal).
//   - Tickets are charged directly on the host's own Stripe account (a "direct charge"), so the money
//     is the host's from the start. TICKET_FEE_PERCENT is Huddle's cut, 0 unless the operator sets it.
// Off until STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are set (README). Plain HTTPS, no SDK.
//
// The store is synchronous and Stripe isn't, so work happens between transactions: decide and write
// down, call Stripe, write the result. What Stripe says is always read back from its API: a webhook
// (its signature checked) or a return to the site only says "go and look". Sessions are matched by the
// id Huddle stored, never by metadata, because a host can make their own on their own account.
import { createHmac, timingSafeEqual } from "node:crypto";
import { fail, id, type DB, type EventRec, type Sale, type Store } from "./store.js";
import { rememberSecret } from "./guard.js";
import { firstName, iso, queue, userById } from "./social.js";
import { activity, capOf, guestName, heads, hostIds, lock, promote, settle, taken, venuePending, type PublicUrl } from "./events.js";
import { CURRENCIES, hasSub, isPremium, money, owes, paidSale, sameperson } from "./premium.js";

export interface StripeConfig {
  key?: string;
  /** One or more (comma-separated): Stripe gives each webhook endpoint its own. */
  webhookSecret?: string;
  /** Premium's monthly price, in whole units. */
  price?: string;
  currency?: string;
  feePercent?: string;
  /** Stands in for the network in tests. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}
export function stripeConfig(env: Record<string, unknown>): StripeConfig {
  const s = (k: string) => (typeof env[k] === "string" && (env[k] as string).trim()) || undefined;
  return { key: s("STRIPE_SECRET_KEY"), webhookSecret: s("STRIPE_WEBHOOK_SECRET"), price: s("PREMIUM_PRICE"), currency: s("PREMIUM_CURRENCY"), feePercent: s("TICKET_FEE_PERCENT") };
}

const API = "https://api.stripe.com/v1";
const VERSION = "2026-12-16.endive";
const MIN = 60_000;
/** Stripe's shortest checkout is 30 minutes; a little over, so the request can't land under it. */
const CHECKOUT = 32 * MIN;
/** Countries a host can be paid in (Stripe fixes it when the account is made). */
export const COUNTRIES: Record<string, string> = { US: "United States", AU: "Australia", CA: "Canada", GB: "United Kingdom", IE: "Ireland", NZ: "New Zealand", DE: "Germany", ES: "Spain", FR: "France", IT: "Italy", NL: "Netherlands" };
export function countryOf(tz?: string) {
  if (/^Australia\//.test(tz ?? "")) return "AU";
  return ({ "Europe/London": "GB", "Europe/Dublin": "IE", "Pacific/Auckland": "NZ", "America/Toronto": "CA", "America/Vancouver": "CA", "Europe/Berlin": "DE", "Europe/Madrid": "ES", "Europe/Paris": "FR", "Europe/Rome": "IT", "Europe/Amsterdam": "NL" } as Record<string, string>)[tz ?? ""] ?? "US";
}

class StripeError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}
const idOf = (x: any): string | undefined => (typeof x === "string" ? x : x?.id);

export type Stripe = ReturnType<typeof makeStripe>;

export function makeStripe(cfg: StripeConfig, store: Store) {
  const net = cfg.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const secrets = (cfg.webhookSecret ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const price = Math.round(Number(cfg.price ?? 8) * 100);
  const currency = CURRENCIES.includes((cfg.currency ?? "usd").toLowerCase()) ? (cfg.currency ?? "usd").toLowerCase() : "usd";
  const feePercent = Math.min(Math.max(Number(cfg.feePercent ?? 0) || 0, 0), 30);
  for (const s of [cfg.key, ...secrets]) rememberSecret(s);

  async function call(method: "GET" | "POST", path: string, params: Record<string, string | number | undefined> = {}, o: { account?: string; once?: string } = {}): Promise<any> {
    const body = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString();
    let r: Response;
    try {
      r = await net(`${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${cfg.key}`, "stripe-version": VERSION, ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...(o.account ? { "stripe-account": o.account } : {}), ...(o.once ? { "idempotency-key": o.once } : {}) },
        body: method === "POST" ? body : undefined,
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new StripeError("couldn't reach Stripe", 0);
    }
    const data: any = await r.json().catch(() => undefined);
    if (!r.ok) throw new StripeError(String(data?.error?.message ?? `HTTP ${r.status}`).slice(0, 160), r.status, data?.error?.code);
    return data;
  }
  /** For something a person is waiting on: a plain message instead of a crash. */
  async function forPerson<T>(what: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (!(e instanceof StripeError)) throw e;
      console.error(`stripe: ${what}: ${e.status} ${e.code ?? ""} ${e.message}`);
      return fail(`Stripe couldn't ${what} just now. Try again in a minute.`);
    }
  }

  // ---------- Premium ----------

  /** The page to pay on. Reuses one they already opened, so two tabs can't become two subscriptions. */
  const startPremium = (uid: string, url: PublicUrl) =>
    forPerson("open the payment page", async () => {
      const cur = store.tx((db) => {
        const me = userById(db, uid);
        if (isPremium(db, me)) fail("You already have Premium.");
        const all = sameperson(db, me);
        return { customer: all.find((u) => u.premium?.customer)?.premium!.customer, last: all.find((u) => u.premium?.sub)?.premium!.sub, open: all.find((u) => u.premiumCheckout)?.premiumCheckout };
      });
      if (cur.open) {
        const s = await call("GET", `/checkout/sessions/${encodeURIComponent(cur.open)}`);
        if (s.status === "complete") return await syncCheckout(s), url("/premium");
        if (s.status === "open" && s.url) return String(s.url);
      }
      const s = await call("POST", "/checkout/sessions", {
        mode: "subscription",
        "line_items[0][quantity]": 1,
        "line_items[0][price_data][currency]": currency,
        "line_items[0][price_data][unit_amount]": price,
        "line_items[0][price_data][recurring][interval]": "month",
        "line_items[0][price_data][product_data][name]": "Huddle Premium",
        client_reference_id: uid,
        "subscription_data[metadata][huddle_user]": uid,
        customer: cur.customer,
        success_url: url("/premium/done"),
        cancel_url: url("/premium"),
      }, { once: `premium-${uid}-${cur.open ?? cur.last ?? "first"}-${Math.floor(Date.now() / (10 * MIN))}` });
      store.tx((db) => (userById(db, uid).premiumCheckout = s.id));
      return String(s.url);
    });

  /** A finished Premium checkout: note the subscription, then read how it stands. */
  async function syncCheckout(s: any) {
    const sub = idOf(s.subscription);
    if (s.mode !== "subscription" || s.status !== "complete" || !sub) return;
    await syncSub(sub, s.client_reference_id);
  }
  async function syncSub(subId: string, uid?: string) {
    const s = await call("GET", `/subscriptions/${encodeURIComponent(subId)}`);
    store.tx((db) => {
      const u = db.users.find((x) => x.premium?.sub === subId) ?? db.users.find((x) => x.id === (uid ?? s.metadata?.huddle_user));
      if (!u || (u.premium?.sub && u.premium.sub !== subId && hasSub(u))) return;
      const was = hasSub(u);
      u.premium = { ...u.premium, customer: idOf(s.customer), sub: subId, status: s.status, endsAt: s.cancel_at ? new Date(s.cancel_at * 1000).toISOString() : undefined };
      const now = hasSub(u);
      if (now) for (const x of sameperson(db, u)) x.premiumCheckout = undefined;
      if (now !== was) queue(db, { userId: u.id, key: "premium", kind: "nudge", urgent: false, title: now ? "Huddle Premium is on" : "Huddle Premium ended", text: now ? "Tickets, custom invitations and no limit on invites." : "Plans already out keep working.", say: now ? "Huddle Premium is on: you can sell tickets, make your own invitations and invite as many people as you like." : "Your Huddle Premium ended. Plans you already sent keep working." });
    });
  }
  /** Back from the payment page: don't make them wait for the webhook. */
  const returned = (uid: string) =>
    forPerson("check the payment", async () => {
      const open = store.tx((db) => sameperson(db, userById(db, uid)).find((u) => u.premiumCheckout)?.premiumCheckout);
      if (open) await syncCheckout(await call("GET", `/checkout/sessions/${encodeURIComponent(open)}`));
      return store.tx((db) => isPremium(db, userById(db, uid)));
    });
  const portal = (uid: string, url: PublicUrl) =>
    forPerson("open your billing page", async () => {
      const customer = store.tx((db) => sameperson(db, userById(db, uid)).find((u) => u.premium?.customer)?.premium!.customer ?? fail("There's no subscription to manage."));
      return String((await call("POST", "/billing_portal/sessions", { customer, return_url: url("/premium") })).url);
    });

  // ---------- where ticket money goes ----------

  /** The host's own Stripe account, set up on Stripe's pages: they're the seller, with their own dashboard. */
  const startPayouts = (uid: string, country: string | undefined, url: PublicUrl) =>
    forPerson("open the payout setup", async () => {
      const cur = store.tx((db) => {
        const me = userById(db, uid);
        if (!me.payouts && !isPremium(db, me)) fail("Selling tickets is part of Huddle Premium.");
        return { account: me.payouts?.account, country: country && COUNTRIES[country] ? country : countryOf(me.tz) };
      });
      let account = cur.account;
      if (!account) {
        const a = await call("POST", "/accounts", {
          country: cur.country,
          "controller[stripe_dashboard][type]": "full",
          "controller[fees][payer]": "account",
          "controller[losses][payments]": "stripe",
          "controller[requirement_collection]": "stripe",
          "metadata[huddle_user]": uid,
        }, { once: `payouts-${uid}-${cur.country}-${Math.floor(Date.now() / (10 * MIN))}` });
        account = store.tx((db) => (userById(db, uid).payouts ??= { account: String(a.id), ready: false }).account);
      }
      return String((await call("POST", "/account_links", { account, type: "account_onboarding", refresh_url: url("/me/payouts/again"), return_url: url("/me/payouts/back") })).url);
    });
  async function syncPayouts(account: string) {
    const a = await call("GET", `/accounts/${encodeURIComponent(account)}`);
    return store.tx((db) => {
      const u = db.users.find((x) => x.payouts?.account === account);
      if (u) u.payouts = { account, ready: !!a.charges_enabled, currency: a.default_currency };
      return !!a.charges_enabled;
    });
  }
  const payoutsBack = (uid: string) =>
    forPerson("check your payout setup", async () => {
      const account = store.tx((db) => userById(db, uid).payouts?.account);
      return account ? syncPayouts(account) : false;
    });

  // ---------- tickets ----------

  const find = (db: DB, evId: string, saleId: string) => {
    const ev = db.events.find((e) => e.id === evId);
    return { ev, sale: ev?.sales?.find((s) => s.id === saleId) };
  };

  /** The page this guest pays on, or undefined if their ticket is already paid. */
  const pay = (evId: string, guestId: string, url: PublicUrl) =>
    forPerson("open the payment page", async () => {
      for (let round = 0; round < 3; round++) {
        const next = store.tx((db) => {
          const ev = db.events.find((e) => e.id === evId) ?? fail("No such event.");
          const g = ev.invites.find((i) => i.id === guestId) ?? fail("RSVP first.");
          if (paidSale(ev, g)) return { paid: true as const };
          if (ev.status === "cancelled" || ev.status === "done") fail(`${ev.title} is ${ev.status === "done" ? "over" : "cancelled"}.`);
          if (g.status !== "unpaid" || !ev.tickets || !owes(ev, g)) return fail("There's nothing to pay. RSVP first if you want to come.");
          if (ev.dateTbd) fail("Tickets open once the date is set.");
          if (venuePending(ev)) fail("Tickets open once the venue is booked.");
          const qty = 1 + g.plusOnes;
          const mine = (ev.sales ??= []).filter((s) => s.guestId === g.id && s.status === "open");
          const same = mine.find((s) => s.qty === qty && s.amount === qty * ev.tickets!.price && s.currency === ev.tickets!.currency && +new Date(s.expiresAt) > Date.now() + 5 * MIN);
          const old = mine.filter((s) => s !== same).map((s) => s.id);
          if (old.length) return { old };
          if (same) return { sale: { ...same }, title: ev.title };
          if (taken(ev, g) + qty > capOf(ev)) fail("Sold out right now. RSVP again to join the waitlist.");
          const host = userById(db, ev.hostId);
          if (!host.payouts?.ready) fail(`${firstName(host)} can't take payments right now. Try again later.`);
          const amount = qty * ev.tickets.price;
          const sale: Sale = { id: id("tk"), guestId: g.id, name: guestName(db, g), qty, amount, currency: ev.tickets.currency, fee: Math.floor((amount * feePercent) / 100), account: host.payouts!.account, status: "open", expiresAt: new Date(Date.now() + CHECKOUT).toISOString() };
          ev.sales.push(sale);
          // Kept for them while they pay, a little past the page's own end so a last-second payment still fits.
          const until = new Date(+new Date(sale.expiresAt) + 2 * MIN).toISOString();
          if (!g.holdUntil || g.holdUntil < until) g.holdUntil = until;
          return { sale: { ...sale }, title: ev.title };
        });
        if (next.paid) return undefined;
        if (next.old) {
          // They changed how many they're bringing, or the price moved: close the old page first.
          for (const s of next.old) await check(evId, s, url, true);
          continue;
        }
        const { sale, title } = next;
        if (sale.url) return sale.url;
        try {
          const s = await call("POST", "/checkout/sessions", {
            mode: "payment",
            "payment_method_types[0]": "card",
            "line_items[0][quantity]": sale.qty,
            "line_items[0][price_data][currency]": sale.currency,
            "line_items[0][price_data][unit_amount]": sale.amount / sale.qty,
            "line_items[0][price_data][product_data][name]": `Ticket: ${title}`,
            "payment_intent_data[application_fee_amount]": sale.fee || undefined,
            client_reference_id: sale.id,
            expires_at: Math.floor(+new Date(sale.expiresAt) / 1000),
            success_url: url(`/e/${evId}/paid`),
            cancel_url: url(`/e/${evId}`),
          }, { account: sale.account, once: `sale-${sale.id}` });
          store.tx((db) => {
            const cur = find(db, evId, sale.id).sale;
            if (cur) (cur.session = s.id), (cur.url = s.url);
          });
          return String(s.url);
        } catch (e) {
          // Stripe said no: this one's dead and the spot is free. (If it never answered, the next click asks again for the same page.)
          if (e instanceof StripeError && e.status >= 400 && e.status < 500)
            store.tx((db) => {
              const { ev, sale: cur } = find(db, evId, sale.id);
              if (cur) cur.status = "expired";
              const g = ev?.invites.find((i) => i.id === guestId);
              if (g) g.holdUntil = undefined;
            });
          throw e;
        }
      }
      return fail("Couldn't open the payment page. Try again in a minute.");
    });

  /** Ask Stripe how a checkout page ended up. close: shut it if nobody has paid yet. */
  async function check(evId: string, saleId: string, url: PublicUrl, close = false) {
    const sale = store.tx((db) => ((s) => s && { ...s })(find(db, evId, saleId).sale));
    if (!sale || sale.status !== "open") return;
    const o = { account: sale.account };
    const path = `/checkout/sessions/${encodeURIComponent(sale.session ?? "")}`;
    let s = sale.session ? await call("GET", path, {}, o) : { status: "expired" };
    if (close && s.status === "open")
      try {
        s = await call("POST", `${path}/expire`, {}, o);
      } catch (e) {
        if (!(e instanceof StripeError) || !e.status) throw e;
        s = await call("GET", path, {}, o); // they paid in between
      }
    if (s.status === "complete" && s.payment_status === "paid") store.tx((db) => paid(db, evId, saleId, s, url));
    else if (s.status === "expired") store.tx((db) => ((cur) => cur?.status === "open" && (cur.status = "expired"))(find(db, evId, saleId).sale));
  }

  function paid(db: DB, evId: string, saleId: string, s: any, url: PublicUrl) {
    const { ev, sale } = find(db, evId, saleId);
    if (!ev || !sale || sale.status !== "open") return;
    const g = ev.invites.find((i) => i.id === sale.guestId);
    const twice = !!paidSale(ev, g);
    Object.assign(sale, { status: "paid", paidAt: iso(), payment: idOf(s.payment_intent), amount: s.amount_total ?? sale.amount, url: undefined });
    // Paid for something that's gone, or paid twice: straight back.
    if (!g || twice || g.status === "declined" || ev.status === "cancelled") return void (sale.status = "refund_due");
    g.status = "yes";
    g.plusOnes = sale.qty - 1;
    g.holdUntil = undefined;
    g.respondedAt = iso();
    ev.updatedAt = iso();
    activity(db, ev, g);
    const who = firstName({ name: guestName(db, g) });
    const n = sale.qty === 1 ? "a ticket" : `${sale.qty} tickets`;
    for (const h of hostIds(ev))
      queue(db, { userId: h, key: `rsvp:${ev.id}:${g.id}`, kind: "rsvp", urgent: false, title: `${guestName(db, g)} bought ${n}: ${ev.title}`, text: `${money(sale.amount, sale.currency)}. ${heads(ev)} of ${capOf(ev)} spots taken.`, say: `${who} bought ${n} for ${ev.title} (${money(sale.amount, sale.currency)}). That's ${heads(ev)} going.`, eventId: ev.id, fromId: g.userId });
    if (g.userId) queue(db, { userId: g.userId, key: `event:${ev.id}:ticket`, kind: "event", urgent: false, title: `You're going: ${ev.title}`, text: `Your ticket is paid (${money(sale.amount, sale.currency)}).`, say: `Your ticket for ${ev.title} is paid, so you're in. Want me to put it on your calendar?`, eventId: ev.id, data: { page: url(`/i/${g.token}`) } });
    if (heads(ev) >= capOf(ev) && ev.status === "inviting") lock(db, ev, "full");
    settle(db, ev);
  }

  /** Back from the payment page. */
  const ticketReturned = (evId: string, guestId: string, url: PublicUrl) =>
    forPerson("check the payment", async () => {
      for (const s of store.tx((db) => db.events.find((e) => e.id === evId)?.sales?.filter((x) => x.guestId === guestId && x.status === "open").map((x) => x.id) ?? [])) await check(evId, s, url);
      return store.tx((db) => ((ev) => !!ev && !!paidSale(ev, ev.invites.find((i) => i.id === guestId)))(db.events.find((e) => e.id === evId)));
    });

  async function refund(evId: string, sale: Sale) {
    const done = (db: DB) => {
      const { ev, sale: s } = find(db, evId, sale.id);
      if (ev && s) refunded(db, ev, s);
    };
    try {
      if (!sale.payment) throw new StripeError("no payment on record", 400);
      const r = await call("POST", "/refunds", { payment_intent: sale.payment, refund_application_fee: sale.fee ? "true" : undefined }, { account: sale.account, once: `refund-${sale.id}-${sale.tries ?? 0}` });
      if (r.status === "failed" || r.status === "canceled") throw new StripeError(`the refund ${r.status}`, 400);
      store.tx(done);
    } catch (e) {
      if (!(e instanceof StripeError)) throw e;
      if (e.code === "charge_already_refunded") return store.tx(done);
      store.tx((db) => {
        const { ev, sale: s } = find(db, evId, sale.id);
        if (!ev || !s) return;
        // No answer: ask again with the same key, so it can't be refunded twice. A no: a fresh try later.
        if (e.status) s.tries = (s.tries ?? 0) + 1;
        s.retryAt = new Date(Date.now() + Math.min(6 * 60, 10 * 2 ** (s.tries ?? 0)) * MIN).toISOString();
        const first = !s.error;
        s.error = e.message;
        if (first) queue(db, { userId: ev.hostId, key: `event:${ev.id}:refund:${s.id}`, kind: "event", urgent: true, title: `Refund stuck: ${s.name}, ${ev.title}`, text: `${money(s.amount, s.currency)}. Stripe said: ${e.message}`, say: `The ${money(s.amount, s.currency)} refund to ${firstName(s)} for ${ev.title} hasn't gone through yet. Stripe says: ${e.message}. Huddle will keep trying; check the balance in your Stripe dashboard.`, eventId: ev.id });
      });
    }
  }
  function refunded(db: DB, ev: EventRec, s: Sale) {
    Object.assign(s, { status: "refunded", refundedAt: iso(), retryAt: undefined, error: undefined });
    ev.updatedAt = iso();
  }

  // ---------- keeping up ----------

  let running = false;
  let again = false;
  /** After any change: refunds that are due, and checkout pages that ended or shouldn't be open any more. Never throws. */
  async function reconcile(url: PublicUrl) {
    if (running) return void (again = true);
    running = true;
    try {
      const jobs = store.tx((db) =>
        db.events.flatMap((ev) =>
          (ev.sales ?? []).flatMap((s) => {
            if (s.status === "refund_due" && (!s.retryAt || +new Date(s.retryAt) <= Date.now())) return [{ evId: ev.id, sale: { ...s }, refund: true }];
            const g = ev.invites.find((i) => i.id === s.guestId);
            const over = +new Date(s.expiresAt) < Date.now() || g?.status !== "unpaid" || ev.status === "cancelled" || ev.status === "done";
            return s.status === "open" && over ? [{ evId: ev.id, sale: { ...s }, refund: false }] : [];
          }),
        ),
      ).slice(0, 40);
      for (const j of jobs)
        try {
          if (!j.refund) await check(j.evId, j.sale.id, url, true);
          // Checked again: the page may have been paid just now, for a plan that's off.
          const due = store.tx((db) => ((s) => (s?.status === "refund_due" && (!s.retryAt || +new Date(s.retryAt) <= Date.now()) ? { ...s } : undefined))(find(db, j.evId, j.sale.id).sale));
          if (due) await refund(j.evId, due);
        } catch (e) {
          console.error("stripe:", e instanceof Error ? e.message : e);
        }
    } catch (e) {
      console.error("stripe:", e instanceof Error ? e.message : e);
    } finally {
      running = false;
    }
    if (again) (again = false), await reconcile(url);
  }

  function signed(raw: string, header: string) {
    const parts = header.split(",").map((x) => x.trim().split("=") as [string, string]);
    const t = parts.find(([k]) => k === "t")?.[1];
    if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
    const given = parts.filter(([k]) => k === "v1").map(([, v]) => Buffer.from(v ?? "", "hex"));
    return secrets.some((k) => {
      const want = createHmac("sha256", k).update(`${t}.${raw}`).digest();
      return given.some((g) => g.length === want.length && timingSafeEqual(g, want));
    });
  }

  /** false: not from Stripe. Throws if Stripe can't be reached, so Stripe sends it again. */
  async function webhook(raw: string, header: string, url: PublicUrl): Promise<boolean> {
    if (!signed(raw, header)) return false;
    const e = JSON.parse(raw);
    const o = e.data?.object ?? {};
    const account: string | undefined = e.account;
    if (o.object === "checkout.session") {
      if (!account) await syncCheckout(await call("GET", `/checkout/sessions/${encodeURIComponent(o.id)}`));
      else {
        const hit = store.tx((db) => { for (const ev of db.events) { const s = ev.sales?.find((x) => x.session === o.id && x.account === account); if (s) return { evId: ev.id, saleId: s.id }; } });
        if (hit) await check(hit.evId, hit.saleId, url);
      }
    } else if (o.object === "subscription" && !account) await syncSub(o.id);
    else if (e.type === "account.updated") await syncPayouts(account ?? o.id);
    else if (e.type === "account.application.deauthorized" && account)
      store.tx((db) => ((u) => u?.payouts && (u.payouts.ready = false))(db.users.find((x) => x.payouts?.account === account)));
    // Refunded from the host's own Stripe dashboard: the ticket goes with it.
    else if (e.type === "charge.refunded" && account && o.refunded === true)
      store.tx((db) => {
        for (const ev of db.events) {
          const s = ev.sales?.find((x) => x.payment && x.payment === idOf(o.payment_intent) && x.account === account && (x.status === "paid" || x.status === "refund_due"));
          if (!s) continue;
          const g = ev.invites.find((i) => i.id === s.guestId);
          if (s.status === "paid" && g?.status === "yes") (g.status = "no"), activity(db, ev, g);
          refunded(db, ev, s);
          if (ev.status === "inviting" || ev.status === "locked") promote(db, ev, url);
        }
      });
    await reconcile(url);
    return true;
  }

  return { priceLabel: money(price, currency), feePercent, startPremium, returned, portal, startPayouts, payoutsBack, pay, ticketReturned, reconcile, webhook };
}

/** On only with both the key and a webhook secret: without webhooks a paid ticket could go unnoticed. */
export const stripeOn = (cfg?: StripeConfig) => !!cfg?.key && !!cfg.webhookSecret;
