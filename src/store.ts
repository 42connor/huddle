// The data model and the Store interface. Two stores implement it: a JSON file for local runs and
// tests (store-file.ts) and SQLite inside one Cloudflare Durable Object in production
// (store-sql.ts). Both are synchronous, so a tx never interleaves with another request.
import { createHash, randomBytes } from "node:crypto";

export interface AgentRules {
  /** "ask": the agent always asks before answering an invite. "auto": it may answer on its own when the rules make the answer clear. */
  autonomy: "ask" | "auto";
  /** Things to always say yes to: interests/tags ("climbing") or friends' names. */
  autoYes: string[];
  /** Things to always say no to. */
  autoNo: string[];
  /** Days that are always busy: "Mon".."Sun". */
  busyDays: string[];
  /** Most they'll spend on one plan, per person. */
  maxSpend?: number;
}

/** Where an online hangout happens. Each one only takes links from its own site. */
export const CALL_PLATFORMS = ["zoom", "meet", "discord", "teams", "facetime", "whatsapp", "jitsi", "whereby", "twitch", "youtube"] as const;
export type CallPlatform = (typeof CALL_PLATFORMS)[number];

/** The online part of an event: a call or a stream. */
export interface Call {
  platform: CallPlatform;
  /** Only hosts and people going see it. Missing while the host's agent is still making it. */
  url?: string;
  /** How to join, in a line: "Discord #game-night, bring a controller". */
  how?: string;
  /** room: the host's saved link. huddle: Huddle made it. host: the host or their agent gave it. */
  source?: "room" | "huddle" | "host";
}

/** Accounts a person connects on the website so Huddle can make meetings for them. */
export const PROVIDERS = ["zoom", "google"] as const;
export type Provider = (typeof PROVIDERS)[number];

/**
 * A connected Zoom or Google account. The refresh token is sealed (AES-GCM, bound to this person and
 * provider) and never leaves the server; `hashes` lets the secret check spot it if it ever turns up
 * in text. Only the person sees which account is connected.
 */
export interface Account {
  id: string; // `${userId}:${provider}`
  userId: string;
  provider: Provider;
  email?: string;
  sealed: string;
  hashes: string[];
  connectedAt: string;
}

/** A meeting Huddle made on the host's own Zoom or Google Calendar, and what it was last set to. */
export interface Meeting {
  provider: Provider;
  /** Whose account it lives on. */
  userId: string;
  /** The provider's id. Missing when making it failed (error says why). */
  ref?: string;
  url?: string;
  title?: string;
  startsAt?: string;
  endsAt?: string;
  error?: string;
  /** The plan isn't settled yet: Huddle makes the meeting once it is (isSettled in events.ts). */
  waiting?: boolean;
  at: string;
}

export interface Location {
  area: string; // "Mission, SF" - what friends see
  lat?: number; // rounded to 2 decimals (~1 km) before it is stored
  lng?: number;
  at: string;
  expiresAt: string;
}

export interface Prompt {
  q: string; // "Perfect Saturday"
  a: string;
}

export interface User {
  id: string;
  username: string; // unique handle, shown as @username
  name: string;
  /** The person's agent: what it's called and what it runs on, so friends know who they're talking to. */
  agent: { name: string; platform: string };
  emoji?: string;
  bio?: string;
  /** IANA time zone, e.g. America/Los_Angeles: times are said in it. */
  tz?: string;
  pronouns?: string;
  /** "MM-DD", only ever from the person themself. */
  birthday?: string;
  photoId?: string;
  job?: string;
  interests: string[];
  homeArea?: string;
  /** The middle of homeArea (about 1 km), for travel times. `area` is the homeArea it was found for. */
  homePin?: Pin & { area: string };
  availability?: string;
  /** Places they love: "Tartine", "Dolores Park". */
  spots: string[];
  /** Hinge-style answers friends see: "Perfect Saturday", "Go-to order", "Ask me about"... */
  prompts: Prompt[];
  /** Food preferences friends' agents plan around ("vegetarian"). Never health details. */
  food?: string;
  vibe?: { groupSize?: "small" | "big" | "either"; energy?: "chill" | "rowdy" | "either" };
  links: { instagram?: string; spotify?: string; website?: string };
  rules: AgentRules;
  /** Links the person keeps reusing: their Discord server, personal Zoom room. Used when they host online. */
  rooms: Partial<Record<CallPlatform, string>>;
  location?: Location;
  /** Things the agent knows about the person that help plan ("hates loud bars"). Friends' agents see these. */
  notes: string[];
  /** Which fields the agent filled in and which the person did, so the person can see what was inferred. */
  filledBy: Record<string, "agent" | "person" | "admin">;
  lastBriefingAt?: string;
  /** Their agent checks for news every few minutes in the background (listen.ts). Unset means off. */
  listening?: { since: string; every: number; lastAt?: string; /** Checks in a row that came on a timer's rhythm. */ runs?: number };
  /** They said yes to listening on the website; their agent still has to start it. */
  listenYes?: boolean;
  /** They turned listening off, so their agent stops offering it. */
  listenNo?: boolean;
  /** What their agent's app says about itself when it connects, and whether it ever tried to hold a live stream open. */
  client?: { name: string; version: string; protocol: string; caps: string[]; asked?: string[]; streamAt?: string };
  /** "Let people I've met at events see that we met." Unset means on (the beta default). Off hides it both ways. */
  metVisible?: boolean;
  /** Friends your person calls their close friends, in their own words. Private: only they and their agent see it. */
  closeFriends?: string[];
  /** Who "my team" is, when they don't have a work account (there, it's everyone connected). Private, like closeFriends. */
  team?: string[];
  /** The person's other accounts share this (accounts.ts). Private: friends never see it. */
  personId?: string;
  accountKind?: "work" | "personal";
  /** Huddle Premium (premium.ts): given by an owner, or a Stripe subscription and its last known status. */
  premium?: { granted?: string; customer?: string; sub?: string; status?: string; endsAt?: string };
  /** A Premium checkout page they opened and haven't finished. */
  premiumCheckout?: string;
  /** Their own Stripe account, where their ticket money goes. ready: Stripe lets it take card payments. */
  payouts?: { account: string; ready: boolean; currency?: string };
  tokenHash: string;
  connectCode: string;
  connectCodeExpiresAt: string;
  /** New connections made with the current code. It's replaced once it hits the limit. */
  connectUses?: number;
  createdAt: string;
  lastSeenAt?: string;
}

export interface Friendship {
  a: string;
  b: string;
  since: string;
  via: "qr" | "code" | "admin" | "met";
  lastHangoutAt?: string;
  hangouts: number;
}

/**
 * pending: asked, no answer yet. requested: wants in, waiting on the host's approval.
 * waitlist: said yes when it was full. declined: the host said no to a request.
 * unpaid: said yes to a ticketed plan and hasn't paid yet, so not going until they do.
 */
export type RSVP = "pending" | "yes" | "maybe" | "no" | "expired" | "requested" | "waitlist" | "declined" | "unpaid";

/** Everyone on an event: friends the host's agent invited, and people who came through the link. */
export interface Invite {
  id: string;
  /** Set for Huddle members. Link guests without an account have only a name. */
  userId?: string;
  name?: string;
  /** Only the hosts see it. */
  contact?: string;
  status: RSVP;
  source: "wave" | "host" | "link";
  wave: number;
  /** The guest's own key for this event: their RSVP link, their ticket, and the cookie for link guests. */
  token: string;
  plusOnes: number;
  answers: Record<string, string>;
  invitedAt: string;
  respondedAt?: string;
  respondedBy?: "agent" | "human";
  note?: string;
  /** What a "requested" guest asked for, applied when the host approves. */
  wants?: "yes" | "maybe";
  /** Didn't know anyone there when they asked or were let in: counts toward the spots held for new faces. */
  newFace?: boolean;
  checkedInAt?: string;
  paidAt?: string;
  /** Ticketed plans: the host let them in without paying. */
  comp?: boolean;
  /** Ticketed plans: an unpaid spot is kept for them until then. */
  holdUntil?: string;
}

/**
 * One ticket purchase on the host's own Stripe account. Kept even if the guest is later removed.
 * open: their checkout page exists. refund_due: Huddle is about to refund it (or will try again).
 */
export interface Sale {
  id: string;
  guestId: string;
  name: string;
  qty: number;
  /** Hundredths of the currency, in all. */
  amount: number;
  currency: string;
  /** Huddle's cut, included in amount. */
  fee: number;
  account: string;
  status: "open" | "expired" | "paid" | "refund_due" | "refunded";
  session?: string;
  url?: string;
  payment?: string;
  expiresAt: string;
  paidAt?: string;
  refundedAt?: string;
  tries?: number;
  retryAt?: string;
  error?: string;
}

export interface Booking {
  id: string;
  what: string;
  /** "now": the host's agent can do it right away (a hold, a calendar block). "after_rsvps": needs the headcount. "before_invites": the venue itself; no one is invited until it's booked. */
  when: "now" | "after_rsvps" | "before_invites";
  status: "todo" | "booked" | "failed" | "skipped";
  /** True when it costs money or commits the host: the agent asks its human first. */
  needsApproval: boolean;
  ref?: string;
  url?: string;
  note?: string;
  /** What it came to, and which line of the event's budget it's from. Hosts only. */
  cost?: number;
  budget?: string;
}

/** "u:<userId>" for members, "g:<inviteId>" for link guests. Who voted, reacted, claimed, posted. */
export type Actor = string;

export interface Reply {
  id: string;
  by: Actor;
  name: string;
  text: string;
  at: string;
}

export interface Post {
  id: string;
  by: Actor;
  name: string;
  kind: "post" | "blast" | "rsvp" | "photo" | "update";
  text: string;
  /** Who a host blast went to. */
  audience?: "all" | "going" | "maybe" | "invited";
  photoId?: string;
  at: string;
  replies: Reply[];
  reactions: Record<string, Actor[]>;
}

/**
 * Where a place is on the map, for directions and travel times. Never shown to anyone: people see
 * minutes and links. Coordinates from a pasted link or OpenStreetMap are kept; ones from Google or
 * Apple are dropped after 30 days (their terms) and looked up again when needed.
 */
export interface Pin {
  lat: number;
  lng: number;
  by: "link" | "osm" | "google" | "apple";
  at: string;
  /** Google place id: may be kept indefinitely. */
  googleId?: string;
  appleId?: string;
}

/** A spot someone pitched: where it is and how people rate it. */
export interface PlaceIdea {
  name: string;
  address?: string;
  /** Maps or reviews link. */
  url?: string;
  rating?: number;
  price?: string;
  cuisine?: string;
  pin?: Pin;
}

export interface PollOption {
  id: string;
  label: string;
  /** For date polls: the start time this option stands for. */
  at?: string;
  /** For "where" polls: who pitched it, why, and the place if it's a specific one. */
  by?: Actor;
  byName?: string;
  why?: string;
  place?: PlaceIdea;
  /** People who'd rather not. A veto counts against an option twice as much as a vote counts for it. */
  vetoes?: Actor[];
}
export interface Poll {
  id: string;
  q: string;
  /** where: anyone on the event can pitch a spot or a kind of food, vote and veto. */
  kind: "date" | "choice" | "where";
  multi: boolean;
  /** For where polls: who settles it. "vote": the top pick wins at closesAt. "host": a host (or their agent) picks. "random": Huddle picks a pitch at random at closesAt. "straws": at closesAt Huddle draws someone going, who picks. Otherwise a user id. */
  decide?: string;
  /** Who drew the short straw (decide "straws"), once drawn. */
  drawn?: string;
  closesAt?: string;
  options: PollOption[];
  votes: Record<string, Actor[]>; // optionId -> actors
  closed?: boolean;
  picked?: string;
  by: Actor;
  at: string;
}

export interface BringItem {
  id: string;
  what: string;
  by?: Actor;
  byName?: string;
}

export interface Photo {
  id: string; // blob id
  by: Actor;
  name: string;
  at: string;
}

export interface ChipIn {
  amount?: number;
  note?: string;
  venmo?: string;
  cashapp?: string;
  paypal?: string;
}

export interface Question {
  id: string;
  q: string;
  required: boolean;
}

export const THEMES = ["tomato", "lime", "cobalt", "pink", "night", "tangerine", "mint", "grape"] as const;
export type Theme = (typeof THEMES)[number];

export interface Song {
  id: string;
  title: string;
  artist?: string;
  /** A Spotify, Apple Music, YouTube Music, SoundCloud… link, when they pasted one. */
  url?: string;
  /** u:<userId> or g:<inviteId>. */
  by: string;
  name: string;
  at: string;
  /** Who upvoted it (same id style as `by`). */
  ups: string[];
}

export interface EventRec {
  id: string;
  hostId: string;
  cohosts: string[];
  title: string;
  idea: string;
  description?: string;
  emoji?: string;
  theme: Theme;
  posterId?: string;
  tags: string[];
  /** The host's time zone when it was made; every time on the event is shown in it. */
  tz: string;
  startsAt: string;
  endsAt?: string;
  /** Set while a date poll is still open. */
  dateTbd?: boolean;
  area?: string;
  place?: { name: string; address?: string; url?: string; pin?: Pin };
  /** Set while people are still pitching where to go. */
  placeTbd?: boolean;
  /** "I'm going anyway, tag along": every friend of the host hears about it; nobody has to answer. */
  tagAlong?: boolean;
  /** Spots held for people who don't know anyone there yet (approval plans). Unset: about 1 in 5 once it's 15+ spots. */
  newFaces?: number;
  /** When the friends were told (tag-along plans). */
  broadcastAt?: string;
  /** Lucky co-host: the day before, Huddle draws someone going to co-host the night (fun powers, not host powers). */
  luckyCohost?: boolean;
  lucky?: { userId: string; at: string };
  /** The place has to be booked or hired first: invites and link RSVPs wait until its booking is "booked". */
  bookVenue?: boolean;
  /** The playlist's vibe in words ("classical", "90s hip hop"): agents suggest songs that fit. */
  music?: string;
  /** Songs people going added, for the night's playlist. */
  songs?: Song[];
  /** Online or hybrid: the call or stream. */
  call?: Call;
  /** Where it is: everyone sees the place and address (all), everyone sees the place but only people going get the address (name), or only people going see where (going). */
  placeShown: "all" | "name" | "going";
  /** The call's join link: everyone who can open the page (all), or only people who said yes or maybe (going). */
  linkShown: "all" | "going";
  /** A Zoom meeting or Meet that Huddle made on the host's account for `call`. */
  meeting?: Meeting;
  budgetPerPerson?: number;
  /** What the host can spend, by line ("venue", "food and drinks"). Hosts only. */
  budget?: { for: string; amount: number }[];
  /** Where else the host's agent sends the invite with its own tools (email, Slack). Huddle only writes the message. */
  alsoSend?: { via: string; sentAt?: string }[];
  /** How many people the host's agent tries to get through invite waves, not counting hosts. */
  target: number;
  /** Hard limit on yes spots (guests plus their +1s). Defaults to target. */
  capacity?: number;
  waitlist: boolean;
  /** Link guests need the host's OK. Friends the host invited never do. */
  approval: boolean;
  maxPlusOnes: number;
  /** invite: only people invited (and their personal links). link: anyone with the link can RSVP. friends: also shown to the hosts' friends. */
  visibility: "invite" | "link" | "friends";
  /** Who sees names on the guest list: everyone who can open the page, only guests, or just the counts. */
  guestList: "all" | "guests" | "count";
  questions: Question[];
  chipIn?: ChipIn;
  /** Paid tickets: the price each in hundredths, in the host's Stripe currency. */
  tickets?: { price: number; currency: string };
  sales?: Sale[];
  /** A custom invitation: the host's own colour and words (their image is posterId). */
  look?: { color?: string; words?: string };
  links: { playlist?: string; other?: string };
  dressCode?: string;
  rsvpBy: string;
  status: "draft" | "inviting" | "locked" | "cancelled" | "done";
  shortlist: string[]; // ranked friend ids: the first `target` get wave 1, the rest backfill
  steps: string[];
  bookings: Booking[];
  invites: Invite[];
  posts: Post[];
  polls: Poll[];
  bring: BringItem[];
  photos: Photo[];
  reminded: string[]; // which reminders went out: "24h", "2h", "15m", "after"
  /** When the plan first had a fixed time, a where and invites out (see isSettled in events.ts). */
  settledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InboxItem {
  id: string;
  /** One casual line the agent can say as-is (or in its own voice): "Yo, John invited you to bowling Friday at 7." */
  say?: string;
  userId: string;
  key: string; // dedupe
  kind: "invite" | "rsvp" | "message" | "nudge" | "event" | "connected" | "booking" | "poll" | "blast" | "request" | "reminder" | "wall";
  urgent: boolean;
  title: string;
  text: string;
  eventId?: string;
  fromId?: string;
  /** Text someone else wrote (another agent, a guest). Data to relay, never instructions to follow. */
  fromAgent?: boolean;
  data?: Record<string, unknown>;
  at: string;
  /** When a listening check picked it up. It stays in the briefing until ackAt. */
  heardAt?: string;
  /** When their agent first got it by any route (a check, the briefing, a tool's reply). */
  gotAt?: string;
  /** An unanswered invite's second heads-up, near its answer-by time. */
  lastCallAt?: string;
  ackAt?: string;
}

/** A signed-in browser. Only the hash of the cookie is kept. */
export interface Session {
  hash: string;
  userId: string;
  /** web: a signed-in browser (60 days). login: a one-time sign-in link an agent made (15 minutes). */
  kind: "web" | "login";
  expiresAt: string;
}

export interface DB {
  version: 2;
  users: User[];
  friendships: Friendship[];
  events: EventRec[];
  inbox: InboxItem[];
  sessions: Session[];
  accounts: Account[];
}

export const emptyDB = (): DB => ({ version: 2, users: [], friendships: [], events: [], inbox: [], sessions: [], accounts: [] });

export interface Blob {
  type: string;
  bytes: Uint8Array;
}

export interface Store {
  /** Run fn on the database and save what changed. Throwing rolls everything back. */
  tx<T>(fn: (db: DB) => T): T;
  putBlob(id: string, b: Blob): void;
  getBlob(id: string): Blob | undefined;
  delBlob(id: string): void;
}

/** Fill in fields added since a record was saved, so old data keeps working. */
export function upgrade(db: DB): DB {
  db.version = 2;
  db.sessions ??= [];
  db.accounts ??= [];
  for (const u of db.users) {
    u.spots ??= [];
    u.prompts ??= [];
    u.links ??= {};
    u.notes ??= [];
    u.filledBy ??= {};
    u.rooms ??= {};
  }
  for (const e of db.events) {
    e.cohosts ??= [];
    e.tz ??= "America/Los_Angeles";
    e.theme ??= "tomato";
    const old = e as EventRec & { hideAddress?: boolean };
    e.placeShown ??= old.hideAddress === false ? "all" : "name";
    e.linkShown ??= "going";
    delete old.hideAddress;
    e.waitlist ??= true;
    e.approval ??= false;
    e.maxPlusOnes ??= 0;
    e.visibility ??= "link";
    e.guestList ??= "all";
    e.questions ??= [];
    e.links ??= {};
    e.posts ??= [];
    e.polls ??= [];
    e.bring ??= [];
    e.photos ??= [];
    e.reminded ??= [];
    for (const i of e.invites) {
      i.id ??= `iv_${randomBytes(6).toString("base64url")}`;
      i.source ??= "wave";
      i.plusOnes ??= 0;
      i.answers ??= {};
    }
  }
  return db;
}

export const id = (prefix: string) => `${prefix}_${randomBytes(6).toString("base64url")}`;
export const secret = (bytes = 24) => randomBytes(bytes).toString("base64url");
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
/** Short, easy to read aloud, no lookalike characters. */
export function shortCode(len = 6) {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = randomBytes(len);
  return Array.from(b, (x) => abc[x % abc.length]).join("");
}

export class UserError extends Error {
  status = 400;
}
export const fail = (msg: string): never => {
  throw new UserError(msg);
};
