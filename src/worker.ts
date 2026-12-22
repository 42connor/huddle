// Cloudflare: the Worker forwards every request to one Durable Object, which holds all of Huddle
// in its SQLite storage and runs requests one at a time (so a transaction never interleaves).
import { DurableObject } from "cloudflare:workers";
import wasm from "@resvg/resvg-wasm/index_bg.wasm";
import syne7 from "../assets/fonts/Syne_700Bold.ttf";
import syne8 from "../assets/fonts/Syne_800ExtraBold.ttf";
import onest4 from "../assets/fonts/Onest_400Regular.ttf";
import onest6 from "../assets/fonts/Onest_600SemiBold.ttf";
import { makeApp, type Handler } from "./app.js";
import { makeRenderer } from "./render.js";
import { sqlStore } from "./store-sql.js";
import { meetingConfig } from "./meetings.js";
import { stripeConfig } from "./stripe.js";

interface Env {
  HUDDLE: DurableObjectNamespace<HuddleDO>;
  PUBLIC_URL?: string;
  FRIEND_CAP?: string;
  JOIN_COOLDOWN_HOURS?: string;
  CODE_USES?: string;
  /** Account ids that can open /admin, comma-separated. */
  OWNER_IDS?: string;
  /** One person's account ids to link at start (`wrangler deploy --var LINK_ACCOUNTS:id,id`). Normally unset. */
  LINK_ACCOUNTS?: string;
  // Optional wrangler secrets: Huddle-made Zoom meetings and Meet links (see README). Unset: off.
  ZOOM_CLIENT_ID?: string;
  ZOOM_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  TOKEN_KEY?: string;
  /** Premium: people a free account can invite to one plan, the monthly price, and Huddle's cut of tickets. */
  FREE_INVITES?: string;
  PREMIUM_PRICE?: string;
  PREMIUM_CURRENCY?: string;
  TICKET_FEE_PERCENT?: string;
  /** Payments (secrets; see README). Unset: Premium can only be given by an owner, and tickets are off. */
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** Maps (all optional; see README): secrets set with `wrangler secret put`. */
  GOOGLE_MAPS_API_KEY?: string;
  APPLE_MAPS_TEAM_ID?: string;
  APPLE_MAPS_KEY_ID?: string;
  APPLE_MAPS_PRIVATE_KEY?: string;
  MAPS_GEOCODER?: string;
}

const png = makeRenderer(async () => ({ wasm, fonts: [syne7, syne8, onest4, onest6].map((f) => new Uint8Array(f as ArrayBuffer)) }));

export class HuddleDO extends DurableObject<Env> {
  app: Handler;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.app = makeApp({ store: sqlStore(ctx.storage.sql), png, publicUrl: env.PUBLIC_URL || undefined, limits: { FRIEND_CAP: env.FRIEND_CAP, JOIN_COOLDOWN_HOURS: env.JOIN_COOLDOWN_HOURS, CODE_USES: env.CODE_USES, FREE_INVITES: env.FREE_INVITES, OWNER_IDS: env.OWNER_IDS, LINK_ACCOUNTS: env.LINK_ACCOUNTS }, meetings: meetingConfig(env as unknown as Record<string, unknown>), maps: { GOOGLE_MAPS_API_KEY: env.GOOGLE_MAPS_API_KEY, APPLE_MAPS_TEAM_ID: env.APPLE_MAPS_TEAM_ID, APPLE_MAPS_KEY_ID: env.APPLE_MAPS_KEY_ID, APPLE_MAPS_PRIVATE_KEY: env.APPLE_MAPS_PRIVATE_KEY, MAPS_GEOCODER: env.MAPS_GEOCODER } });
  }
  async fetch(req: Request) {
    return this.app(req, { ip: req.headers.get("cf-connecting-ip") ?? undefined });
  }
}

export default {
  async fetch(req: Request, env: Env) {
    const u = new URL(req.url);
    if (u.protocol === "http:" && !["localhost", "127.0.0.1"].includes(u.hostname)) return Response.redirect(`https://${u.host}${u.pathname}${u.search}`, 301);
    return env.HUDDLE.get(env.HUDDLE.idFromName("main")).fetch(req);
  },
} satisfies ExportedHandler<Env>;
