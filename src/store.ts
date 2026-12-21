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
  location?: Location;
  /** Things the agent knows about the person that help plan ("hates loud bars"). Friends' agents see these. */
  notes: string[];
  /** Which fields the agent filled in and which the person did, so the person can see what was inferred. */
  filledBy: Record<string, "agent" | "person">;
  lastBriefingAt?: string;
  tokenHash: string;
  connectCode: string;
  connectCodeExpiresAt: string;
  createdAt: string;
  lastSeenAt?: string;
}

export interface Friendship {
  a: string;
  b: string;
  since: string;
  via: "qr" | "code" | "admin";
  lastHangoutAt?: string;
  hangouts: number;
}

/**
 * pending: asked, no answer yet. requested: wants in, waiting on the host's approval.
 * waitlist: said yes when it was full. declined: the host said no to a request.
 */
export type RSVP = "pending" | "yes" | "maybe" | "no" | "expired" | "requested" | "waitlist" | "declined";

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
  checkedInAt?: string;
  paidAt?: string;
}

export interface Booking {
  id: string;
  what: string;
  /** "now": the host's agent can do it right away (a hold, a calendar block). "after_rsvps": needs the headcount. */
  when: "now" | "after_rsvps";
  status: "todo" | "booked" | "failed" | "skipped";
  /** True when it costs money or commits the host: the agent asks its human first. */
  needsApproval: boolean;
  ref?: string;
  url?: string;
  note?: string;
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

export interface PollOption {
  id: string;
  label: string;
  /** For date polls: the start time this option stands for. */
  at?: string;
}
export interface Poll {
  id: string;
  q: string;
  kind: "date" | "choice";
  multi: boolean;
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
  place?: { name: string; address?: string; url?: string };
  /** Hide the street address from anyone who hasn't said yes. */
  hideAddress: boolean;
  budgetPerPerson?: number;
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
  reminded: string[]; // which reminders went out: "24h", "2h", "after"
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
}

export const emptyDB = (): DB => ({ version: 2, users: [], friendships: [], events: [], inbox: [], sessions: [] });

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
  for (const u of db.users) {
    u.spots ??= [];
    u.prompts ??= [];
    u.links ??= {};
    u.notes ??= [];
    u.filledBy ??= {};
  }
  for (const e of db.events) {
    e.cohosts ??= [];
    e.tz ??= "America/Los_Angeles";
    e.theme ??= "tomato";
    e.hideAddress ??= true;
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
