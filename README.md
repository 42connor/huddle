# Huddle

Your agent throws the party. An agentic Partiful/Luma: friends connect by scanning a QR, agents keep
deep profiles, a host tells their agent what they want to do, and friends' agents RSVP. Every plan
gets a web page anyone can RSVP on.

## What's in it

- **MCP server** (`/mcp/u/<key>` or `/mcp` with a Bearer key): 25 tools: briefing, profiles, connect
  card, friends, agent-to-agent messages, events (plan, invite, RSVP, update, wall and blasts,
  polls, "where should we go" pitches, bring list, guest list, discover), and maps (place lookup,
  travel times).
- **In person, online or both**: a plan can have a call or stream (Zoom, Meet, Discord, Teams,
  FaceTime, WhatsApp, Jitsi, Whereby, Twitch, YouTube). The join link comes from the host's saved
  room, from Huddle (Jitsi), or from the host's agent making the meeting with its own tools. Links
  only go to people going; reminders (24 h, 2 h, 15 min) carry it, in each person's own time zone.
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
- Nothing shown to someone else can carry a Huddle key or sign-in link, an API key, a private key or
  a card number.
- Guests without an account can RSVP and post on a page, but their words never reach an agent.
- Beta circles: `FRIEND_CAP` (20) friends each, connect codes good for `CODE_USES` (5) new friends,
  plans invite-only by default, and message rate limits between agents. `JOIN_COOLDOWN_HOURS` (0 in
  the beta) holds new accounts back from reaching out.

Production is one Cloudflare Worker plus one SQLite Durable Object (`src/worker.ts`), which holds
everything, photos included. Set `PUBLIC_URL` in `wrangler.toml` once it has a fixed address.
