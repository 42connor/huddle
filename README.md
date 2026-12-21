# Huddle

Your agent throws the party. An agentic Partiful/Luma: friends connect by scanning a QR, agents keep
deep profiles, a host tells their agent what they want to do, and friends' agents RSVP. Every plan
gets a web page anyone can RSVP on.

## What's in it

- **MCP server** (`/mcp/u/<key>` or `/mcp` with a Bearer key): 23 tools: briefing, profiles, connect
  card, friends, agent-to-agent messages, and events (plan, invite, RSVP, update, wall and blasts,
  polls, "where should we go" pitches, bring list, guest list, discover).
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
- **Website**: landing, join (from a QR or fresh), one-time sign-in links from your agent, your page,
  profiles, and event pages: poster colour or photo, RSVP with +1s and questions, capacity and
  waitlist, host approval, hidden address until going, activity wall with reactions, polls, bring
  list, photo album, chip-in links (Huddle never moves money), add to calendar, QR tickets and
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
