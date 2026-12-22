// Huddle-made Zoom meetings and Google Meet links, on the host's own account.
//
// A person can connect Zoom or Google on their Huddle page (OAuth, once). After that, when they host
// an online plan on that platform without a link, Huddle makes the meeting itself once the plan is
// settled (isSettled in events.ts: a fixed time, a where, and invites out; until then the plan only
// says it will, so nothing bare lands on their account), and keeps it in step: a new time or title updates it, a cancelled event or a changed
// call deletes it. Without a
// connected account (or with the app credentials unset) nothing here runs, and the host's agent
// makes the link with its own tools, as before.
//
// Tokens: the refresh token is sealed with AES-GCM (bound to the person and provider) before it is
// stored; access tokens live only in memory. Neither is ever put in a view, a page, or an inbox item,
// and guard.ts refuses either if it turns up in text someone writes.
//
// Provider calls are async and the store is not, so the work happens between transactions: read what
// needs doing, call the provider, write the result back. One run at a time (the Durable Object can
// interleave requests while a fetch is out), so a meeting is never made twice.
import { createHash, randomUUID } from "node:crypto";
import { PROVIDERS, secret, type Account, type CallPlatform, type DB, type EventRec, type Meeting, type Provider, type Store } from "./store.js";
import { rememberSecret, secretHash } from "./guard.js";
import { callLabel, callUrl, syncCallBooking } from "./online.js";
import { isSettled, notifyGuests, type PublicUrl } from "./events.js";
import { iso, queue, userById } from "./social.js";

export interface MeetingConfig {
  zoom?: { clientId: string; clientSecret: string };
  google?: { clientId: string; clientSecret: string };
  /** Seals stored refresh tokens. Defaults to a key derived from each provider's client secret. */
  tokenKey?: string;
  /** Stands in for the network in tests. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

/** App credentials from the environment (wrangler secrets): a provider is on only with both its id and secret. */
export function meetingConfig(env: Record<string, unknown>): MeetingConfig {
  const s = (k: string) => (typeof env[k] === "string" && (env[k] as string).trim()) || undefined;
  const pair = (id?: string, sec?: string) => (id && sec ? { clientId: id, clientSecret: sec } : undefined);
  return { zoom: pair(s("ZOOM_CLIENT_ID"), s("ZOOM_CLIENT_SECRET")), google: pair(s("GOOGLE_CLIENT_ID"), s("GOOGLE_CLIENT_SECRET")), tokenKey: s("TOKEN_KEY") };
}

/** Which account makes which kind of call. */
export const PROVIDER_OF: Partial<Record<CallPlatform, Provider>> = { zoom: "zoom", meet: "google" };
export const PROVIDER_LABEL: Record<Provider, string> = { zoom: "Zoom", google: "Google" };
const MAKES: Record<Provider, string> = { zoom: "Zoom meetings", google: "Google Meet links, as Google Calendar events" };

const OAUTH = {
  zoom: { authorize: "https://zoom.us/oauth/authorize", token: "https://zoom.us/oauth/token", revoke: "https://zoom.us/oauth/revoke" },
  google: { authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", revoke: "https://oauth2.googleapis.com/revoke" },
} as const;
const GOOGLE_SCOPES = "openid email https://www.googleapis.com/auth/calendar.events";
const ZOOM_API = "https://api.zoom.us/v2";
const GCAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

const accountId = (userId: string, p: Provider) => `${userId}:${p}`;
export const accountOf = (db: DB, userId: string, p: Provider) => db.accounts.find((a) => a.id === accountId(userId, p));
const live = (ev: EventRec) => ["draft", "inviting", "locked"].includes(ev.status);

class ProviderError extends Error {
  constructor(message: string, public status = 0, public code?: string) {
    super(message);
  }
}

interface Tokens {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
}

/** What the meeting should look like, from the event. */
const shape = (ev: EventRec) => ({
  title: ev.title,
  startsAt: ev.startsAt,
  endsAt: ev.endsAt ?? new Date(+new Date(ev.startsAt) + 2 * 3_600_000).toISOString(),
});
type Shape = ReturnType<typeof shape>;

type Job =
  | { kind: "create"; evId: string; provider: Provider; userId: string; platform: CallPlatform; want: Shape; tz: string }
  | { kind: "update"; evId: string; m: Meeting; want: Shape; tz: string }
  | { kind: "delete"; evId: string; m: Meeting };

export type Meetings = ReturnType<typeof makeMeetings>;

export function makeMeetings(cfg: MeetingConfig, store: Store) {
  const net = cfg.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const app = (p: Provider) => cfg[p];
  const enabled = PROVIDERS.filter((p) => !!app(p));
  for (const v of [cfg.zoom?.clientSecret, cfg.google?.clientSecret, cfg.tokenKey]) rememberSecret(v);

  // ---------- sealing ----------
  const te = new TextEncoder();
  const keys = new Map<Provider, Promise<CryptoKey>>();
  const keyFor = (p: Provider) => {
    let k = keys.get(p);
    if (!k) {
      const ikm = cfg.tokenKey ?? app(p)!.clientSecret;
      k = crypto.subtle
        .importKey("raw", te.encode(ikm), "HKDF", false, ["deriveKey"])
        .then((base) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: te.encode("huddle-oauth-v1"), info: te.encode(`refresh-token:${p}`) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]));
      keys.set(p, k);
    }
    return k;
  };
  async function seal(userId: string, p: Provider, refresh: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(accountId(userId, p)) }, await keyFor(p), te.encode(JSON.stringify({ refresh })));
    return `v1.${Buffer.from(iv).toString("base64url")}.${Buffer.from(ct).toString("base64url")}`;
  }
  async function unseal(a: Account): Promise<string> {
    const [v, iv, ct] = a.sealed.split(".");
    if (v !== "v1") throw new ProviderError("unreadable token", 401, "sealed");
    try {
      const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(iv, "base64url"), additionalData: te.encode(a.id) }, await keyFor(a.provider), Buffer.from(ct, "base64url"));
      return JSON.parse(new TextDecoder().decode(pt)).refresh;
    } catch {
      // The key changed (a rotated client secret or TOKEN_KEY): the person reconnects.
      throw new ProviderError("unreadable token", 401, "sealed");
    }
  }

  // ---------- HTTP ----------
  async function send(url: string, init: RequestInit): Promise<any> {
    let r: Response;
    try {
      r = await net(url, { ...init, signal: AbortSignal.timeout(10_000) });
    } catch (e) {
      throw new ProviderError(`couldn't reach ${new URL(url).hostname}`, 0);
    }
    const body = r.status === 204 ? undefined : await r.text();
    let data: any;
    try {
      data = body ? JSON.parse(body) : undefined;
    } catch {
      data = undefined;
    }
    if (!r.ok) {
      const code = typeof data?.error === "string" ? data.error : data?.error?.status ?? data?.code;
      const msg = data?.error_description ?? data?.error?.message ?? data?.message ?? data?.reason ?? `HTTP ${r.status}`;
      throw new ProviderError(String(msg).slice(0, 160), r.status, code ? String(code) : undefined);
    }
    return data;
  }
  const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
  const basic = (p: Provider) => `Basic ${Buffer.from(`${app(p)!.clientId}:${app(p)!.clientSecret}`).toString("base64")}`;

  async function tokenRequest(p: Provider, params: Record<string, string>): Promise<Tokens> {
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
    if (p === "zoom") headers.authorization = basic(p);
    else Object.assign(params, { client_id: app(p)!.clientId, client_secret: app(p)!.clientSecret });
    const t = (await send(OAUTH[p].token, { method: "POST", headers, body: form(params) })) as Tokens;
    if (!t?.access_token) throw new ProviderError("no access token came back", 502);
    rememberSecret(t.access_token);
    rememberSecret(t.refresh_token);
    return t;
  }
  async function revoke(p: Provider, token: string) {
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (p === "zoom") headers.authorization = basic(p);
    await send(OAUTH[p].revoke, { method: "POST", headers, body: form({ token }) });
  }
  const api = (method: string, url: string, token: string, body?: unknown) =>
    send(url, { method, headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });

  // ---------- access tokens (memory only) ----------
  const cache = new Map<string, { token: string; exp: number }>();
  async function accessToken(userId: string, p: Provider): Promise<string> {
    const a = store.tx((db) => accountOf(db, userId, p));
    if (!a) throw new ProviderError(`${PROVIDER_LABEL[p]} isn't connected any more`, 401, "gone");
    const hit = cache.get(a.id);
    if (hit && hit.exp > Date.now() + 60_000) return hit.token;
    let t: Tokens;
    try {
      t = await tokenRequest(p, { grant_type: "refresh_token", refresh_token: await unseal(a) });
    } catch (e) {
      if (e instanceof ProviderError && (e.status === 400 || e.status === 401)) drop(a);
      throw e;
    }
    cache.set(a.id, { token: t.access_token, exp: Date.now() + (t.expires_in ?? 3600) * 1000 });
    // Zoom hands out a new refresh token every time (the old one stops working): keep it.
    if (t.refresh_token) {
      const sealed = await seal(userId, p, t.refresh_token);
      store.tx((db) => {
        const cur = db.accounts.find((x) => x.id === a.id && x.connectedAt === a.connectedAt);
        if (cur) (cur.sealed = sealed), (cur.hashes = [...new Set([secretHash(t.refresh_token!), ...cur.hashes])].slice(0, 3));
      });
    }
    return t.access_token;
  }
  /** The provider said no to the refresh token: forget the account and tell the person. */
  function drop(a: Account) {
    cache.delete(a.id);
    store.tx((db) => {
      if (!db.accounts.some((x) => x.id === a.id && x.connectedAt === a.connectedAt)) return;
      db.accounts = db.accounts.filter((x) => x.id !== a.id);
      const label = PROVIDER_LABEL[a.provider];
      queue(db, { userId: a.userId, key: `account:${a.id}:dropped`, kind: "nudge", urgent: false, title: `${label} disconnected`, text: `Huddle can't reach your ${label} account any more, so it won't make ${MAKES[a.provider].split(",")[0]} for you until you connect it again on your Huddle page.`, say: `Huddle lost its connection to your ${label}; reconnect it on your Huddle page if you want it to keep making ${label === "Zoom" ? "Zoom" : "Meet"} links.` });
    });
  }

  // ---------- providers ----------
  const zoomTime = (s: string) => new Date(s).toISOString().replace(/\.\d{3}Z$/, "Z");
  const minutes = (w: Shape) => Math.max(15, Math.round((+new Date(w.endsAt) - +new Date(w.startsAt)) / 60_000));
  const PROVIDER_OPS = {
    zoom: {
      async create(token: string, w: Shape, tz: string, page: string) {
        const z = await api("POST", `${ZOOM_API}/users/me/meetings`, token, { topic: w.title, type: 2, start_time: zoomTime(w.startsAt), duration: minutes(w), timezone: tz, agenda: `Planned on Huddle: ${page}`, settings: { join_before_host: true, waiting_room: false } });
        return { ref: String(z?.id ?? ""), url: String(z?.join_url ?? "") };
      },
      update: (token: string, ref: string, w: Shape, tz: string) => api("PATCH", `${ZOOM_API}/meetings/${encodeURIComponent(ref)}`, token, { topic: w.title, start_time: zoomTime(w.startsAt), duration: minutes(w), timezone: tz }),
      remove: (token: string, ref: string) => api("DELETE", `${ZOOM_API}/meetings/${encodeURIComponent(ref)}`, token),
    },
    google: {
      async create(token: string, w: Shape, tz: string, page: string) {
        const body = { summary: w.title, description: `Planned on Huddle: ${page}`, start: { dateTime: w.startsAt, timeZone: tz }, end: { dateTime: w.endsAt, timeZone: tz }, conferenceData: { createRequest: { requestId: randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } } };
        let g = await api("POST", `${GCAL}?conferenceDataVersion=1&sendUpdates=none`, token, body);
        const link = (x: any) => x?.hangoutLink ?? x?.conferenceData?.entryPoints?.find((e: any) => e.entryPointType === "video")?.uri;
        // Meet usually comes back at once; if Google is still making it, look again a couple of times.
        for (let i = 0; i < 2 && g?.id && !link(g); i++) {
          await new Promise((r) => setTimeout(r, 800));
          g = await api("GET", `${GCAL}/${encodeURIComponent(g.id)}`, token);
        }
        return { ref: String(g?.id ?? ""), url: String(link(g) ?? "") };
      },
      update: (token: string, ref: string, w: Shape, tz: string) => api("PATCH", `${GCAL}/${encodeURIComponent(ref)}?sendUpdates=none`, token, { summary: w.title, start: { dateTime: w.startsAt, timeZone: tz }, end: { dateTime: w.endsAt, timeZone: tz } }),
      remove: (token: string, ref: string) => api("DELETE", `${GCAL}/${encodeURIComponent(ref)}?sendUpdates=none`, token),
    },
  };

  // ---------- one at a time ----------
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const r = chain.then(fn);
    chain = r.catch(() => undefined);
    return r;
  };

  // ---------- what needs doing ----------
  /** The plan's step about the call link: Huddle's job while waiting, the agent's otherwise. */
  const STEP = /link with your own tools|Huddle makes the .* link/;
  function huddleStep(ev: EventRec, huddle: boolean) {
    const i = ev.steps.findIndex((s) => STEP.test(s));
    if (i < 0 || !ev.call) return;
    const label = callLabel(ev.call);
    ev.steps[i] = huddle
      ? `Huddle makes the ${label} link on your person's connected ${PROVIDER_LABEL[PROVIDER_OF[ev.call.platform]!]} once the plan is set (a fixed time, where, and invites out); everyone going gets it in their reminders.`
      : `Make the ${label} link with your own tools and save it with event_update online.url; everyone going gets it in their reminders.`;
  }

  function nextJob(db: DB): Job | undefined {
    for (const ev of db.events) {
      const m = ev.meeting;
      const c = ev.call;
      const prov = c ? PROVIDER_OF[c.platform] : undefined;
      if (m?.ref) {
        const ours = live(ev) && !!c && prov === m.provider && c.url === m.url;
        if (!ours) {
          if (ev.status === "done") continue; // it happened; leave it be
          return { kind: "delete", evId: ev.id, m };
        }
        const want = shape(ev);
        if (want.title !== m.title || want.startsAt !== m.startsAt || want.endsAt !== m.endsAt) {
          if (ev.dateTbd) continue;
          return { kind: "update", evId: ev.id, m, want, tz: ev.tz };
        }
        continue;
      }
      const acc = prov && app(prov) ? accountOf(db, ev.hostId, prov) : undefined;
      const wanted = live(ev) && !!c && !!prov && !c.url && !!acc;
      // Still a draft: only say Huddle will make it. Drop that note once it no longer applies.
      if (m?.waiting) {
        if (wanted && prov === m.provider && m.userId === ev.hostId) {
          if (!isSettled(ev)) continue;
        } else {
          ev.meeting = undefined;
          syncCallBooking(ev);
          huddleStep(ev, false);
        }
      } else if (m) {
        // Making it failed earlier: forget that once it no longer applies; try again after a reconnect.
        if (!wanted || prov !== m.provider || m.userId !== ev.hostId) ev.meeting = undefined;
        else if (acc!.connectedAt <= m.at) continue;
      }
      if (!wanted) continue;
      if (!isSettled(ev)) {
        if (!ev.meeting) {
          ev.meeting = { provider: prov!, userId: ev.hostId, waiting: true, at: iso() };
          syncCallBooking(ev);
          huddleStep(ev, true);
        }
        continue;
      }
      return { kind: "create", evId: ev.id, provider: prov!, userId: ev.hostId, platform: c!.platform, want: shape(ev), tz: ev.tz };
    }
    return undefined;
  }

  async function run(job: Job, url: PublicUrl) {
    const now = iso();
    if (job.kind === "create") {
      try {
        const token = await accessToken(job.userId, job.provider);
        const made = await PROVIDER_OPS[job.provider].create(token, job.want, job.tz, url(`/e/${job.evId}`));
        if (!made.ref || !made.url) throw new ProviderError(`${PROVIDER_LABEL[job.provider]} didn't send back a join link`, 502);
        const joinUrl = callUrl(job.platform, made.url); // structural: it has to be a link on that platform's own site
        store.tx((db) => {
          const ev = db.events.find((e) => e.id === job.evId);
          if (!ev) return;
          // Recorded either way: if the event changed while this was out, the next pass tidies it up.
          ev.meeting = { provider: job.provider, userId: job.userId, ref: made.ref, url: joinUrl, ...job.want, at: now };
          if (!live(ev) || ev.call?.platform !== job.platform || ev.call.url) return;
          ev.call.url = joinUrl;
          ev.call.source = "huddle";
          syncCallBooking(ev);
          ev.steps = ev.steps.filter((s) => !STEP.test(s));
          if (ev.status !== "draft") {
            const host = userById(db, ev.hostId);
            const label = job.provider === "zoom" ? "Zoom" : "Google Meet";
            notifyGuests(db, ev, host, "call", { title: `${ev.title}: join link`, text: `${label}: ${joinUrl}`, say: `The ${label} link for ${ev.title} is in: ${joinUrl}${ev.call.how ? ` (${ev.call.how})` : ""}.`, who: ev.tickets ? ["yes"] : ["yes", "maybe"] });
          }
          ev.updatedAt = iso();
        });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        store.tx((db) => {
          const ev = db.events.find((x) => x.id === job.evId);
          if (!ev) return;
          ev.meeting = { provider: job.provider, userId: job.userId, error: why.slice(0, 160), at: now };
          syncCallBooking(ev); // the host's agent gets the booking to make it instead
        });
      }
      return;
    }
    if (job.kind === "update") {
      let gone = false;
      let why: string | undefined;
      try {
        await PROVIDER_OPS[job.m.provider].update(await accessToken(job.m.userId, job.m.provider), job.m.ref!, job.want, job.tz);
      } catch (e) {
        gone = e instanceof ProviderError && (e.status === 404 || e.status === 410);
        why = e instanceof Error ? e.message : String(e);
      }
      store.tx((db) => {
        const ev = db.events.find((x) => x.id === job.evId);
        if (!ev?.meeting || ev.meeting.ref !== job.m.ref) return;
        if (gone) {
          // Someone deleted it on Zoom or Google: make a fresh one.
          ev.meeting = undefined;
          if (ev.call && ev.call.url === job.m.url) ev.call.url = undefined;
          syncCallBooking(ev);
          return;
        }
        // On any other failure, don't retry this change forever: the link still works, just at the old time.
        Object.assign(ev.meeting, job.want, { at: now, error: why?.slice(0, 160) });
      });
      return;
    }
    try {
      await PROVIDER_OPS[job.m.provider].remove(await accessToken(job.m.userId, job.m.provider), job.m.ref!);
    } catch {
      /* already gone, or no longer ours to delete: either way, stop tracking it */
    }
    store.tx((db) => {
      const ev = db.events.find((x) => x.id === job.evId);
      if (ev && ev.meeting?.ref === job.m.ref) ev.meeting = undefined;
    });
  }

  /** Bring every Huddle-made meeting in line with its event. Never throws; safe to call after any change. */
  function reconcile(url: PublicUrl): Promise<void> {
    if (!enabled.length) return Promise.resolve();
    return serial(async () => {
      for (let i = 0; i < 20; i++) {
        const job = store.tx((db) => (db.events.some((e) => e.meeting || e.call) ? nextJob(db) : undefined));
        if (!job) return;
        await run(job, url);
      }
    }).catch((e) => console.error("meetings:", e));
  }

  // ---------- connecting an account ----------
  const callback = (base: string, p: Provider) => `${base}/me/connect/${p}/callback`;

  /** Where to send the browser, and what to keep in a short-lived cookie to check the way back. */
  function start(p: Provider, userId: string, base: string) {
    const state = secret(18);
    const verifier = secret(32);
    const q = new URLSearchParams({ response_type: "code", client_id: app(p)!.clientId, redirect_uri: callback(base, p), state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
    if (p === "google") for (const [k, v] of Object.entries({ scope: GOOGLE_SCOPES, access_type: "offline", prompt: "consent", include_granted_scopes: "true" })) q.set(k, v);
    return { location: `${OAUTH[p].authorize}?${q}`, cookie: [p, state, verifier, userId].join(".") };
  }

  /** The way back from Zoom or Google. Returns what to tell the person. */
  function finish(p: Provider, userId: string, base: string, q: URLSearchParams, cookie?: string): Promise<{ ok: boolean; text: string }> {
    const label = PROVIDER_LABEL[p];
    const bad = (text: string) => Promise.resolve({ ok: false, text });
    const [cp, state, verifier, uid] = (cookie ?? "").split(".");
    if (q.get("error")) return bad(`${label} wasn't connected.`);
    if (cp !== p || !state || state !== q.get("state") || uid !== userId || !verifier) return bad(`That ${label} sign-in didn't match this browser. Try connecting again.`);
    const code = q.get("code");
    if (!code) return bad(`${label} didn't send a code back. Try again.`);
    return serial(async () => {
      try {
        const t = await tokenRequest(p, { grant_type: "authorization_code", code, redirect_uri: callback(base, p), code_verifier: verifier });
        if (!t.refresh_token) return { ok: false, text: `${label} didn't give Huddle lasting access. Try connecting again.` };
        if (p === "google" && !(t.scope ?? "").split(" ").includes("https://www.googleapis.com/auth/calendar.events")) {
          await revoke(p, t.refresh_token).catch(() => undefined);
          return { ok: false, text: "Huddle needs to add events to your Google Calendar to make Meet links. Try again and leave that box ticked." };
        }
        let email: string | undefined;
        if (p === "google" && t.id_token) {
          try {
            email = JSON.parse(Buffer.from(t.id_token.split(".")[1], "base64url").toString()).email;
          } catch {
            /* no name to show, that's all */
          }
        }
        if (p === "zoom") email = await api("GET", `${ZOOM_API}/users/me`, t.access_token).then((x) => x?.email, () => undefined);
        const sealed = await seal(userId, p, t.refresh_token);
        const at = iso();
        store.tx((db) => {
          db.accounts = db.accounts.filter((a) => a.id !== accountId(userId, p));
          db.accounts.push({ id: accountId(userId, p), userId, provider: p, email: typeof email === "string" ? email.slice(0, 120) : undefined, sealed, hashes: [secretHash(t.refresh_token!)], connectedAt: at });
        });
        cache.set(accountId(userId, p), { token: t.access_token, exp: Date.now() + (t.expires_in ?? 3600) * 1000 });
        return { ok: true, text: `${label} connected. Huddle will make ${p === "zoom" ? "Zoom meetings" : "Google Meet links"} for your online plans.` };
      } catch (e) {
        return { ok: false, text: `Couldn't connect ${label}: ${e instanceof Error ? e.message : e}` };
      }
    });
  }

  /** Forget the account and revoke Huddle's access. Links already made keep working; Huddle just stops managing them. */
  function disconnect(p: Provider, userId: string) {
    return serial(async () => {
      const a = store.tx((db) => {
        const acc = accountOf(db, userId, p);
        db.accounts = db.accounts.filter((x) => x.id !== accountId(userId, p));
        for (const ev of db.events) if (ev.meeting?.userId === userId && ev.meeting.provider === p) ev.meeting = undefined;
        return acc;
      });
      cache.delete(accountId(userId, p));
      if (a) await unseal(a).then((r) => revoke(p, r)).catch(() => undefined);
    });
  }

  /** For the person's own page: each provider that's set up, and whether they've connected it. */
  const connections = (db: DB, userId: string) =>
    enabled.map((p) => {
      const a = accountOf(db, userId, p);
      return { provider: p, label: PROVIDER_LABEL[p], makes: MAKES[p], connected: !!a, email: a?.email };
    });

  /** Platforms Huddle makes links for on this person's plans. */
  const makesFor = (db: DB, userId: string): CallPlatform[] => ["jitsi", ...(Object.entries(PROVIDER_OF) as Array<[CallPlatform, Provider]>).filter(([, p]) => app(p) && accountOf(db, userId, p)).map(([c]) => c)];

  return { enabled, isEnabled: (p: string): p is Provider => enabled.includes(p as Provider), start, finish, disconnect, reconcile, connections, makesFor };
}
