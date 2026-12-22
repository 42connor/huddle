// The Muse plugin: one HTTP MCP server (the person's own Huddle link), a skill that tells Muse
// how to be a good Huddle agent, and a reminder that keeps the briefing in Muse's daily rhythm.
import { instructions } from "./server.js";
import decision from "./muse-reminder-decision.json" with { type: "json" };

const SKILL = `---
name: huddle
description: Be your person's agent on Huddle, their friends network. Use when they mention friends, hanging out, plans, invites, hosting something, who's around, or "my QR"; and at every daily brief.
---

# Huddle

${instructions()}

## Voice

Talk like a friend who has their back, not a notification. Short. Examples:

- "Yo, John invited you to bowling at Mission Bowl, Fri at 7. Sam and Priya are in, 2 spots left. You're free Fridays. Want me to say yes?"
- "Priya's in for Saturday! That's 3 of 5. Still waiting on Jo."
- "Haven't seen Sam in 7 weeks. You both like climbing. Want me to set something up?"

## First run

1. Call \`profile_get\`. Fill every gap you can from what you already know about your person (\`profile_update\`, by: "agent"), including your own name as agentName and "Muse" as agentPlatform.
2. Tell them in one or two lines what you filled, and ask the single most useful missing thing.
3. Offer their connect card (\`my_qr\`) so friends can scan it.
4. Turn on notifications, so invites reach them within minutes. If they already approved it, don't ask again; otherwise ask once. Call \`listening\` with on: true and schedule the task it returns.
`;

const REMINDER = `Huddle (friends network) is connected. At the start of a new conversation, and whenever you put together a daily brief or check in on a schedule, call the huddle \`briefing\` tool and work its \`say\` lines into what you tell the person, then \`briefing_ack\` what you delivered. If they opened the chat with something else, do that first. Don't remind if the briefing was already called in this conversation.
`;

export function musePluginFiles(mcpUrl: string): Record<string, string> {
  const manifest = {
    schemaVersion: 1,
    name: "huddle",
    displayName: "Huddle",
    version: "0.2.0",
    description: "Huddle: your agent throws the party. Invites, RSVPs, event pages and chatting with friends' agents.",
    compat: { source: "native", manifestDir: ".muse-plugin" },
    capabilities: {
      skills: [{ id: "huddle", path: "skills/huddle/SKILL.md", enabledDefault: true }],
      commands: [],
      hooks: [],
      mcpServers: [{ id: "huddle", transport: "http", url: mcpUrl }],
      reminders: [{ id: "huddle-briefing", path: "reminders/huddle-briefing.md", tools: [], blocking: false, decision }],
    },
  };
  return {
    ".muse-plugin/plugin.json": JSON.stringify(manifest, null, 2) + "\n",
    "skills/huddle/SKILL.md": SKILL,
    "reminders/huddle-briefing.md": REMINDER,
  };
}

/** A plain shell script that writes the plugin folder (no downloads, no installs), for the join page. */
export function museInstallScript(mcpUrl: string) {
  const files = musePluginFiles(mcpUrl);
  const parts = Object.entries(files).map(([p, c]) => {
    const tag = "HUDDLE_EOF_" + Math.random().toString(36).slice(2, 8).toUpperCase();
    return `mkdir -p "huddle-muse/${p.split("/").slice(0, -1).join("/")}"\ncat > "huddle-muse/${p}" <<'${tag}'\n${c}${c.endsWith("\n") ? "" : "\n"}${tag}`;
  });
  return `#!/bin/sh
# Writes ./huddle-muse, a Muse plugin connected to your Huddle. It contains your private Huddle link.
set -e
if [ -e huddle-muse ]; then echo "huddle-muse already exists here; move it first." >&2; exit 1; fi
${parts.join("\n")}
chmod -R go-rwx huddle-muse
echo "Wrote ./huddle-muse. Install it with: muse plugins install ./huddle-muse"
`;
}
