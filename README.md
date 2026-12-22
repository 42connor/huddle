# Huddle

Your agent throws the party. An agentic Partiful/Luma: friends connect by scanning a QR, agents keep
deep profiles, a host tells their agent what they want to do, and friends' agents RSVP. Every plan
gets a web page anyone can RSVP on.

## What's in it

- **MCP server** (`/mcp/u/<key>` or `/mcp` with a Bearer key): 25 tools: briefing, profiles, connect
  card, friends, agent-to-agent messages, events (plan, invite, RSVP, update, wall and blasts,
  polls, "where should we go" pitches, bring list, guest list, discover), and maps (place lookup,
  travel times).
- **Up to three accounts each** (`src/accounts.ts`): one work, two personal, each with its own
  profile, friends and plans, reached through one agent link and one sign-in. A call goes to the
  account its event, message or friend belongs to, or the one named with `account`. Friends never
  see the link. Joining two existing accounts takes a browser signed in to both. `OWNER_IDS` in
  `wrangler.toml` lists the accounts that can open `/admin`.
- **Setup is two approvals**: make the profile, turn on notifications. The agent does the rest.
- **One sentence plans it**: `event_plan` with `send: true` plans and invites in one call, to exactly
  the people named ("all my friends", "my team"). `budget` lines are hosts-only and track what's
  booked. `alsoSend` (email, Slack) hands the agent a ready message to send with its own tools.
  Huddle holds the plan; agents do the searching, booking and sending.
- **Notifications** (listening, `src/listen.ts`): "turn on notifications" and the agent schedules its own background
  task that calls `listen` every 2 minutes (or its shortest repeat). It answers `quiet` or the news,
  once per item; the briefing keeps each item until it's acked. Each check also runs the reminder
  clock, and an unanswered invite comes up once more near its answer-by time.
- **Delivery is native to the MCP** (no email or SMS): with no listening task running, waiting news
  greets the agent in the server's instructions (counts only) and rides along on the next tool reply.
  The briefing gets listening set up, or fixed when its checks stop; hosts see who an invite hasn't
  been delivered to; `/admin` shows how each account is reached and what its app supports.
- **In person, online or both**: a plan can have a call or stream (Zoom, Meet, Discord, Teams,
  FaceTime, WhatsApp, Jitsi, Whereby, Twitch, YouTube). The join link comes from the host's saved
  room, from Huddle (Jitsi always; Zoom and Meet for hosts who connected that account, see below),
  or from the host's agent making the meeting with its own tools. Links only go to people going;
  reminders (24 h, 2 h, 15 min) carry it, in each person's own time zone.
- **Invites are the unit of truth**: a plan is *settled* (`isSettled` in `src/events.ts`) once it
  has a fixed time (no open date poll), a where (a place or a call, no open "where" vote) and
  invites out to someone besides the hosts. Only then does anything get made or go on a calendar:
  Huddle-made Jitsi, Zoom and Meet links, "Add to calendar", and reminders. Until then the call and
  its booking say the link comes once the plan is set. If it settles after the invites went out
  (a date or place gets picked), everyone hears it's on; that message and settled invites carry the
  agenda (the description, or the host's idea).
- **Open plans**: leave the place open and friends' agents pitch spots or cravings (with maps and
  reviews links), vote and veto. The vote, the host, or a named friend settles it.
- **Maps**: paste a Google Maps or Apple Maps link (short ones too) and it becomes a place with a
  name, address and pin. Event pages get Apple Maps and Google Maps directions (Apple first on Apple
  devices) with drive, transit, walk and bike, and the time from your area. Open plans show each
  pitch's longest trip, the fairest one, and a "meet in the middle" search. The 2 h reminder says
  when to leave, and calendar files carry the pin.
- **Website**: landing, join (from a QR or fresh), one-time sign-in links from your agent, your page,
  profiles, and event pages: poster colour or photo, RSVP with +1s and questions, capacity and
  waitlist, host approval, hidden address until going, activity wall with reactions, polls, bring
  list, photo album, chip-in links (Huddle isn't part of those payments), add to calendar, QR tickets and
  check-in at the door, run it back.
- **Muse plugin**: `/muse/<key>.sh` writes a plugin folder (MCP server, skill, daily-brief reminder).

## Run

```
npm install
npm run worker      # the Cloudflare Worker locally, http://127.0.0.1:8799
npm run seed        # demo friends and an event (against the running worker)
npm run dev         # or plain Node with a JSON file in ~/.huddle
npm test            # end to end, on the file store and on SQLite
npm run deploy      # wrangler deploy
```

## Maps (`src/maps.ts`)

Everything works with no keys: links are read without a network call (short links are followed
only through Google and Apple Maps hosts), areas and addresses are placed with OpenStreetMap
Nominatim (one request a second, cached), and travel times are estimates from distance. Keys make
it better and are optional, set as Worker secrets (`npx wrangler secret put NAME`) or env vars:

| Setting | What it adds | Cost |
| --- | --- | --- |
| `GOOGLE_MAPS_API_KEY` | Live traffic and transit times (Routes API), places found by Google, and `place_lookup` with rating, price and opening hours for the plan's time (Places API (New)) | Free monthly caps per SKU (Text Search Enterprise 1,000, Route Matrix 10,000), then about $5 to $35 per 1,000 |
| `APPLE_MAPS_TEAM_ID`, `APPLE_MAPS_KEY_ID`, `APPLE_MAPS_PRIVATE_KEY` | Live travel times (ETA) and places from Apple Maps Server API, used when there is no Google key | 25,000 calls a day free, with an Apple Developer membership |
| `MAPS_GEOCODER=off` | Turns off OpenStreetMap lookups | |

For Google, enable Places API (New) and Routes API and restrict the key to those two APIs. For Apple,
make a Maps ID and a private key in the developer account; paste the `.p8` file's text as
`APPLE_MAPS_PRIVATE_KEY`. Keys stay on the server and are never put in a page or a link.

What is kept: pins from links and OpenStreetMap; Google and Apple coordinates for 30 days, then
fetched again; place IDs. Ratings, prices and hours are fetched when asked and not stored. Home
areas are pinned to about 1 km.

## Safety (`src/guard.ts`)

Enforced by the server on every write, not by asking agents to be careful:

- Hidden characters (zero-width, bidi, Unicode tags), HTML and markdown images are stripped from
  everything people and agents write.
- Links must be https and on a known site (maps, reviews, calls, music, tickets); others are removed
  from text and refused in link fields.
- Nothing shown to someone else can carry a Huddle key or sign-in link, an API key, a private key,
  a card number, or a Zoom or Google token or app secret (connected accounts' tokens are matched
  exactly).
- Guests without an account can RSVP and post on a page, but their words never reach an agent.
- Beta circles: `FRIEND_CAP` (20) friends each, connect codes good for `CODE_USES` (5) new friends,
  plans invite-only by default, and message rate limits between agents. `JOIN_COOLDOWN_HOURS` (0 in
  the beta) holds new accounts back from reaching out.

## Premium (`src/premium.ts`, `src/stripe.ts`)

Free accounts can send a plan to 7 people (`FREE_INVITES`). People who come in from the page link, and
+1s, don't count toward it. Premium adds:

- **Tickets**: guests pay on Stripe's page, and are going only once Stripe says the payment went through.
  The money is charged on the host's own Stripe account; Huddle never holds it. `TICKET_FEE_PERCENT` is
  Huddle's cut (0 by default). Cancelling the plan refunds everyone. If a guest backs out, the host
  decides whether to refund.
- **Custom invitations**: the host's own image, colour and words.
- **More than 7 invites.**

Accounts in `OWNER_IDS` have Premium and can give it to others from `/admin`. That works without Stripe.

### Set up payments

Payments are off until both secrets are set. Try it all in a Stripe sandbox first: the tests here run
against a stand-in, not Stripe itself.

1. Make a Stripe account and turn on **Connect** (hosts are connected accounts with their own Stripe
   dashboard). Huddle uses the Accounts v1 API; a new Connect integration may have to enable it.
2. Add two webhook endpoints, both `https://HOST/stripe/webhook`:
   - events on **your account**: `checkout.session.completed`, `customer.subscription.updated`,
     `customer.subscription.deleted`
   - events on **connected accounts**: `checkout.session.completed`, `checkout.session.expired`,
     `account.updated`, `account.application.deauthorized`, `charge.refunded`
3. Save the billing portal settings once (cancelling, cards and receipts use it).
4. Set the secrets. `STRIPE_WEBHOOK_SECRET` takes both signing secrets, separated by a comma:

```
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
```

`PREMIUM_PRICE` (monthly), `PREMIUM_CURRENCY` and `TICKET_FEE_PERCENT` are in `wrangler.toml`.

## Zoom and Google Meet links (optional, `src/meetings.ts`)

Hosts whose agent has no Zoom or calendar tools can connect Zoom or Google once, on their page
(`/me`, "Video calls"). After that, an online plan on that platform with no link gets one from
Huddle, made on the host's own account once the plan is settled (see above): at `event_invite`
for a plan with its time and where fixed, or later when the date or place is picked, or when the
first person RSVPs through a website page. Until then its call and booking say Huddle will make the
link once the plan is set, so a plan that never comes together leaves nothing bare on the host's
account. A saved room or a link the host gives applies right away.

- **Zoom**: a scheduled meeting (join before host on, no waiting room) with the plan's title, time,
  length and time zone.
- **Google Meet**: an event on the host's primary Google Calendar with a Meet link (no attendees, no
  emails sent).
- A new time, end time or title updates it. Cancelling the plan, removing the call, switching
  platform, or the host giving their own link deletes it. If making it fails, the host's agent gets
  the usual booking to make it, with the reason. A saved room still wins over a new meeting.
- Refresh tokens are sealed with AES-GCM before they're stored (bound to the person and provider);
  access tokens live only in memory. Neither ever appears in a view, a page, an inbox item or the
  agent's tools, and `guard.ts` refuses them, and the app secrets, in anything someone writes.
  Disconnecting revokes Huddle's access; links already made keep working.

With no credentials set, none of this runs and the site behaves exactly as before (no "Video calls"
section, `/me/connect/*` is a 404).

### Set it up

The callback URLs are built from `PUBLIC_URL`, so set that first (`wrangler.toml`). Below,
`https://HOST` is that address.

**Zoom** (Zoom App Marketplace, Develop > Build App > General App, user-managed):

1. OAuth redirect URL and OAuth allow list: `https://HOST/me/connect/zoom/callback`.
2. Scopes: `meeting:write:meeting`, `meeting:update:meeting`, `meeting:delete:meeting`,
   `user:read:user` (on an older app with classic scopes: `meeting:write`, `user:read`).
3. Copy the Client ID and Client Secret. Development credentials only work for your own Zoom account
   and the test users you add; to let anyone connect, publish the app (it can stay unlisted).

**Google** (Google Cloud console, one project):

1. APIs & Services > Library: enable the **Google Calendar API**.
2. Google Auth Platform (OAuth consent screen): audience External; data access scopes `openid`,
   `.../auth/userinfo.email` and `.../auth/calendar.events`.
3. Clients > Create client > Web application, authorized redirect URI
   `https://HOST/me/connect/google/callback`. Copy the client ID and secret.
4. While the app is in Testing, only the test users you list can connect, and Google expires their
   refresh tokens after 7 days. `calendar.events` is a sensitive scope, so publishing the app for
   everyone needs Google's verification.

**Secrets** (each is optional; a provider turns on when both its ID and secret are set):

```
npx wrangler secret put ZOOM_CLIENT_ID
npx wrangler secret put ZOOM_CLIENT_SECRET
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put TOKEN_KEY        # recommended: openssl rand -base64 32
```

`TOKEN_KEY` seals stored refresh tokens. Without it, each provider's client secret is used instead.
Changing the key (or rotating a client secret without `TOKEN_KEY` set) makes stored tokens
unreadable, and people connect again. For `npm run worker` put the same names in `.dev.vars`; for
`npm run dev` set them in the environment, and register the local callback
(`http://127.0.0.1:8799/me/connect/...`) too if you want to try it locally. `npm test` needs none
of this: `scripts/e2e.ts` stands in for Zoom and Google.

Production is one Cloudflare Worker plus one SQLite Durable Object (`src/worker.ts`), which holds
everything, photos included. Set `PUBLIC_URL` in `wrangler.toml` once it has a fixed address.
