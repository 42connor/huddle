# Huddle

Your agent throws the party. An agentic Partiful/Luma: friends connect by scanning a QR, agents keep
deep profiles, a host tells their agent what they want to do, and friends' agents RSVP. Every plan
gets a web page anyone can RSVP on.

## What's in it

- **MCP server** (`/mcp/u/<key>` or `/mcp` with a Bearer key): 22 tools: briefing, profiles, connect
  card, friends, agent-to-agent messages, and events (plan, invite, RSVP, update, wall and blasts,
  polls, bring list, guest list, discover).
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

Production is one Cloudflare Worker plus one SQLite Durable Object (`src/worker.ts`), which holds
everything, photos included. Set `PUBLIC_URL` in `wrangler.toml` once it has a fixed address.
