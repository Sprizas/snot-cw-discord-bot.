
const DISCORD_API = "https://discord.com/api/v10";

const MEMBER_OPTIONS = [
  {
    name: "user",
    description: "Select a linked Discord user",
    type: 6,
    required: false
  },
  {
    name: "name",
    description: "Roblox username or display name (manual)",
    type: 3,
    required: false
  }
];

const COMMANDS = [
  {
    name: "rank",
    description: "Check a clan member's position",
    options: MEMBER_OPTIONS
  },
  {
    name: "hourly",
    description: "Check a clan member's hourly gain",
    options: MEMBER_OPTIONS
  },
  {
    name: "stats",
    description: "Check a clan member's full stats",
    options: MEMBER_OPTIONS
  },
  {
    name: "hourlyrank",
    description: "Show the hourly Clan Points leaderboard"
  },
  {
    name: "rubies",
    description: "Check a member's Rubies balance and gains",
    options: MEMBER_OPTIONS
  },
  {
    name: "rubiesrank",
    description: "Show the SNOT Rubies leaderboard"
  },
  {
    name: "rubiesstats",
    description: "Show the clan's Rubies statistics"
  },
  {
    name: "rubiesdonations",
    description: "Show today's Rubies increase leaderboard"
  },
  {
    name: "daily",
    description: "Check a member's Rubies increase today",
    options: MEMBER_OPTIONS
  },
  {
    name: "start",
    description: "Start Clan Wars tracking",
    default_member_permissions: "8",
    options: [
      {
        type: 1,
        name: "cw",
        description: "Start CW tracking"
      }
    ]
  },
  {
    name: "cw",
    description: "Clan Wars tracking controls",
    default_member_permissions: "8",
    options: [
      {
        type: 1,
        name: "end",
        description: "Stop CW tracking"
      }
    ]
  }
];

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Setup-Key"
};

function hexToBytes(hex) {
  return new Uint8Array(
    hex.match(/.{1,2}/g).map(byte => parseInt(byte, 16))
  );
}

async function verifyDiscord(request, body, publicKey) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");

  if (!signature || !timestamp || !publicKey) return false;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      hexToBytes(publicKey),
      { name: "Ed25519" },
      false,
      ["verify"]
    );

    return await crypto.subtle.verify(
      "Ed25519",
      key,
      hexToBytes(signature),
      new TextEncoder().encode(timestamp + body)
    );
  } catch (error) {
    console.error("Signature error:", error.message);
    return false;
  }
}

async function registerCommands(env) {
  return fetch(
    `${DISCORD_API}/applications/${env.APPLICATION_ID}/commands`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bot ${env.BOT_TOKEN}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(COMMANDS)
    }
  );
}

async function editOriginal(interaction, env, content) {
  const url =
    `${DISCORD_API}/webhooks/${env.APPLICATION_ID}/` +
    `${interaction.token}/messages/@original`;

  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      content: String(content).slice(0, 1990)
    })
  });

  if (!response.ok) {
    console.error(
      "DISCORD EDIT ERROR:",
      response.status,
      (await response.text()).slice(0, 500)
    );
  }
}

async function fetchClanData(env, api) {
  const base = env.APPS_SCRIPT_URL.replace(/\/$/, "");
  const url = new URL(base);
  url.searchParams.set("api", api);

  const response = await fetch(url);
  const responseText = await response.text();

  console.log("APPS SCRIPT STATUS:", response.status);
  console.log("APPS SCRIPT RESPONSE:", responseText.slice(0, 1000));

  if (!response.ok) {
    throw new Error(`Apps Script HTTP ${response.status}`);
  }

  let data;

  try {
    data = JSON.parse(responseText);
  } catch {
    throw new Error("Apps Script returned invalid JSON.");
  }

  if (data.ready === false) {
    throw new Error("Clan data is not ready yet.");
  }

  return data;
}

// --------------------------------------------------
// CW TRACKING CONTROL
// --------------------------------------------------

// Discord Administrator permission is bit 3 (value 8).
function isAdministrator(interaction) {
  const permissions = interaction.member?.permissions;

  if (!permissions) return false;

  try {
    return (BigInt(permissions) & 8n) === 8n;
  } catch {
    return false;
  }
}

async function setCWTracking(env, action) {
  if (!env.CW_CONTROL_SECRET) {
    throw new Error("CW_CONTROL_SECRET Cloudflare secret is missing.");
  }

  if (!env.APPS_SCRIPT_URL) {
    throw new Error("APPS_SCRIPT_URL is missing.");
  }

  const response = await fetch(env.APPS_SCRIPT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      action: action,
      secret: env.CW_CONTROL_SECRET
    })
  });

  const responseText = await response.text();

  if (!response.ok) {
    throw new Error(
      `Apps Script control request failed: HTTP ${response.status}`
    );
  }

  let result;

  try {
    result = JSON.parse(responseText);
  } catch {
    throw new Error(
      "Apps Script control endpoint returned invalid JSON."
    );
  }

  if (result.ok !== true) {
    throw new Error(
      "Apps Script rejected the tracking control request."
    );
  }

  return result;
}

async function processTrackingCommand(
  interaction,
  env,
  command,
  subcommand
) {
  if (!isAdministrator(interaction)) {
    await editOriginal(
      interaction,
      env,
      "⛔ Only server administrators can control Clan Wars tracking."
    );
    return;
  }

  if (command === "start" && subcommand === "cw") {
    const result = await setCWTracking(env, "start");

    await editOriginal(
      interaction,
      env,
      result.tracking
        ? "✅ **Clan Wars tracking started.** Snapshots will resume on the next scheduled run."
        : "⚠️ The tracker did not confirm that it started."
    );

    return;
  }

  if (command === "cw" && subcommand === "end") {
    const result = await setCWTracking(env, "stop");

    await editOriginal(
      interaction,
      env,
      result.tracking === false
        ? "🛑 **Clan Wars tracking stopped.** No new snapshots or hourly reports will be collected until `/start cw` is used."
        : "⚠️ The tracker did not confirm that it stopped."
    );

    return;
  }

  await editOriginal(
    interaction,
    env,
    "Unknown tracking command."
  );
}

// --------------------------------------------------
// GENERAL HELPERS
// --------------------------------------------------

function formatNumber(value) {
  if (value == null || !Number.isFinite(Number(value))) {
    return "Collecting data";
  }

  return Number(value).toLocaleString("en-US");
}

function username(member) {
  return String(member.username || member.n || "").trim();
}

function displayName(member) {
  return String(
    member.displayName || member.d || username(member)
  ).trim();
}

function rubies(member) {
  return Number(member.rubies ?? member.balance ?? member.c ?? 0);
}

function points(member) {
  return Number(member.points ?? member.p ?? 0);
}

function findMember(members, name) {
  const search = String(name).toLowerCase().trim();

  const matches = members.filter(member =>
    username(member).toLowerCase() === search ||
    displayName(member).toLowerCase() === search
  );

  if (!matches.length) {
    return {
      error: `I couldn't find ${name} in the SNOT clan leaderboard.`
    };
  }

  if (matches.length > 1) {
    return {
      error: `Multiple members match ${name}. Please use their exact Roblox username.`
    };
  }

  return { member: matches[0] };
}

// Shared Hatch Tracker account-link lookup for all member commands.
async function findLinkedRobloxUsername(env, discordId) {
  if (!discordId) return null;

  if (!env.HATCH_DB) {
    throw new Error("Hatch Tracker database binding is missing.");
  }

  const link = await env.HATCH_DB.prepare(`
    SELECT username
    FROM discord_links
    WHERE discord_id = ?
    LIMIT 1
  `).bind(String(discordId)).first();

  return link?.username ? String(link.username).trim() : null;
}

// Resolve a Discord user to their linked Roblox username.
// Manual Roblox name remains a fallback.
async function resolveMemberName(env, selectedUserId, manualName, interaction) {
  if (selectedUserId) {
    const linkedUsername = await findLinkedRobloxUsername(
      env,
      selectedUserId
    );

    if (linkedUsername) {
      return linkedUsername;
    }

    if (!manualName) {
      await editOriginal(
        interaction,
        env,
        "That Discord user hasn't linked a Roblox account with Hatch Tracker yet. They can use **/link username**, or you can enter a Roblox username manually using the **name** option."
      );

      return null;
    }
  }

  return manualName ? String(manualName).trim() : null;
}

function todayGain(member, entries) {
  const user = username(member).toLowerCase();
  const display = displayName(member).toLowerCase();

  const entry = (entries || []).find(item =>
    username(item).toLowerCase() === user ||
    displayName(item).toLowerCase() === display
  );

  return entry
    ? entry.todayGain ?? entry.gain ?? entry.rubiesGain ?? entry.amount ?? null
    : member.todayGain ?? null;
}

// --------------------------------------------------
// POINTS COMMANDS
// --------------------------------------------------

async function processPoints(
  command,
  name,
  selectedUserId,
  interaction,
  env
) {
  const data = await fetchClanData(env, "stats");
  const members = data.members || data.leaderboard || [];

  if (!Array.isArray(members)) {
    throw new Error("Invalid members list.");
  }

  // Hourly Points leaderboard
  if (command === "hourlyrank") {
    const ranked = [...members]
      .filter(member =>
        member.hourlyGain != null &&
        Number.isFinite(Number(member.hourlyGain))
      )
      .sort((a, b) =>
        Number(b.hourlyGain) - Number(a.hourlyGain)
      );

    if (!ranked.length) {
      await editOriginal(
        interaction,
        env,
        "Hourly Points data is not available yet."
      );
      return;
    }

    const lines = ranked.map((member, index) =>
      `**${index + 1}.** ${displayName(member)} — ⭐ +${formatNumber(member.hourlyGain)}`
    );

    await editOriginal(
      interaction,
      env,
      `📈 **SNOT Hourly Points Leaderboard**\n` +
      `Ranked by Points gained in the last hour.\n\n` +
      lines.join("\n")
    );

    return;
  }

  // Resolve Discord link for rank, hourly and stats.
  name = await resolveMemberName(
    env,
    selectedUserId,
    name,
    interaction
  );

  if (!name) {
    if (!selectedUserId) {
      await editOriginal(
        interaction,
        env,
        "Please select a Discord user or enter a Roblox username."
      );
    }
    return;
  }

  const found = findMember(members, name);

  if (found.error) {
    await editOriginal(interaction, env, found.error);
    return;
  }

  const member = found.member;
  const memberName = displayName(member);
  const rank = member.rank ?? "Unknown";
  const hourly = member.hourlyGain;
  const daily = member.dailyGain;

  let message;

  if (command === "rank") {
    message = `🏆 ${memberName} is ranked #${rank} in SNOT.`;
  } else if (command === "hourly") {
    message = hourly == null
      ? "Hourly gain is not available yet."
      : `📈 ${memberName} gained ${formatNumber(hourly)} points in the last hour.`;
  } else {
    message =
      `📊 **SNOT Member Stats: ${memberName}**\n` +
      `🏆 Rank: #${rank}\n` +
      `⭐ Points: ${formatNumber(points(member))}\n` +
      `📈 Hourly gain: ${formatNumber(hourly)}\n` +
      `📅 Daily gain: ${formatNumber(daily)}`;
  }

  await editOriginal(interaction, env, message);
}

// --------------------------------------------------
// RUBIES COMMANDS
// --------------------------------------------------

async function processRubies(
  command,
  name,
  selectedUserId,
  interaction,
  env
) {
  const data = await fetchClanData(env, "rubies");
  const members = Array.isArray(data.members) ? data.members : [];

  const sorted = [...members].sort(
    (a, b) => rubies(b) - rubies(a)
  );

  if (command === "rubiesstats") {
    await editOriginal(
      interaction,
      env,
      `💎 **SNOT Rubies Statistics**\n` +
      `💰 Clan Rubies: ${formatNumber(data.rubies)}\n` +
      `🌍 Global Rank: #${data.globalRank ?? "Unknown"}\n` +
      `🏆 Season Rank: #${data.seasonRank ?? "Unknown"}\n` +
      `👥 Members: ${data.memberCount ?? members.length}\n` +
      `📈 Hourly increase: ${formatNumber(data.hourlyGain)}\n` +
      `📅 Daily increase: ${formatNumber(data.dailyGain)}\n` +
      `🌅 Today's increase: ${formatNumber(data.todayGain)}`
    );
    return;
  }

  if (command === "rubiesrank") {
    if (!sorted.length) {
      await editOriginal(
        interaction,
        env,
        "The Rubies leaderboard is not available yet."
      );
      return;
    }

    const lines = sorted.slice(0, 20).map((member, index) =>
      `**${index + 1}.** ${displayName(member)} — 💎 ${formatNumber(rubies(member))}`
    );

    await editOriginal(
      interaction,
      env,
      `💎 **SNOT Rubies Leaderboard**\n${lines.join("\n")}`
    );
    return;
  }

  if (command === "rubiesdonations") {
    if (data.todayBaselineAvailable === false) {
      await editOriginal(
        interaction,
        env,
        "⏳ Today's Rubies increase leaderboard is not ready. A snapshot from before midnight Europe/Vilnius is needed."
      );
      return;
    }

    const entries = members.map(member => ({
      member,
      gain: todayGain(member, data.todayGains)
    })).filter(entry => entry.gain != null);

    if (!entries.length) {
      await editOriginal(
        interaction,
        env,
        "⏳ Today's Rubies increase data is still being collected."
      );
      return;
    }

    entries.sort((a, b) => Number(b.gain) - Number(a.gain));

    const lines = entries.slice(0, 20).map((entry, index) =>
      `**${index + 1}.** ${displayName(entry.member)} — 💎 +${formatNumber(entry.gain)}`
    );

    await editOriginal(
      interaction,
      env,
      `📅 **SNOT Today's Rubies Increase**\n` +
      `Since 00:00 Europe/Vilnius\n` +
      `${lines.join("\n")}\n\n` +
      `*Based on balance changes, not verified donations.*`
    );
    return;
  }

  // Resolve Discord link for rubies and daily.
  name = await resolveMemberName(
    env,
    selectedUserId,
    name,
    interaction
  );

  if (!name) {
    if (!selectedUserId) {
      await editOriginal(
        interaction,
        env,
        "Please select a Discord user or enter a Roblox username."
      );
    }
    return;
  }

  const found = findMember(members, name);

  if (found.error) {
    await editOriginal(interaction, env, found.error);
    return;
  }

  const member = found.member;
  const memberName = displayName(member);

  if (command === "daily") {
    if (data.todayBaselineAvailable === false) {
      await editOriginal(
        interaction,
        env,
        "⏳ Today's Rubies increase is not available yet. A snapshot from before midnight Europe/Vilnius is needed."
      );
      return;
    }

    const gain = todayGain(member, data.todayGains);

    await editOriginal(
      interaction,
      env,
      gain == null
        ? `⏳ Today's Rubies increase for ${memberName} is still being collected.`
        : `📅 **${memberName} — Today's Rubies Increase**\n` +
          `💎 +${formatNumber(gain)} Rubies since 00:00 Europe/Vilnius\n\n` +
          `*Based on balance changes, not verified donations.*`
    );
    return;
  }

  if (command === "rubies") {
    const rank = sorted.findIndex(item =>
      username(item).toLowerCase() ===
      username(member).toLowerCase()
    ) + 1;

    await editOriginal(
      interaction,
      env,
      `💎 **${memberName} — Rubies Stats**\n` +
      `🏆 Rubies Rank: #${rank || "Unknown"}\n` +
      `💰 Balance: ${formatNumber(rubies(member))}\n` +
      `📈 Hourly increase: ${formatNumber(member.hourlyGain)}\n` +
      `📅 Daily increase: ${formatNumber(member.dailyGain)}\n` +
      `🌅 Today's increase: ${formatNumber(todayGain(member, data.todayGains))}`
    );
  }
}

// --------------------------------------------------
// COMMAND ROUTER
// --------------------------------------------------

async function processCommand(interaction, env) {
  try {
    const command = interaction.data.name;
    const options = interaction.data.options || [];

    const subcommand = options.find(option => option.type === 1)?.name || null;

    // Tracking commands
    if (command === "start" || command === "cw") {
      await processTrackingCommand(
        interaction,
        env,
        command,
        subcommand
      );
      return;
    }

    const name =
      options.find(option => option.name === "name")?.value || null;

    const selectedUserId =
      options.find(option => option.name === "user")?.value || null;

    if (
      ["rank", "hourly", "stats", "hourlyrank"].includes(command)
    ) {
      await processPoints(
        command,
        name,
        selectedUserId,
        interaction,
        env
      );
    } else if (
      ["rubies", "rubiesrank", "rubiesstats", "rubiesdonations", "daily"].includes(command)
    ) {
      await processRubies(
        command,
        name,
        selectedUserId,
        interaction,
        env
      );
    } else {
      await editOriginal(interaction, env, "Unknown command.");
    }
  } catch (error) {
    console.error("COMMAND ERROR:", error.message || String(error));

    await editOriginal(
      interaction,
      env,
      "Something went wrong while processing the command. Please try again later."
    );
  }
}

// --------------------------------------------------
// WORKER ENTRY POINT
// --------------------------------------------------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS
      });
    }

    if (url.pathname === "/" && request.method === "GET") {
      return new Response("SNOT CW Discord Bot is running.");
    }

    if (url.pathname === "/register" && request.method === "POST") {
      if (
        request.headers.get("X-Setup-Key") !== env.SETUP_SECRET
      ) {
        return new Response("Unauthorized", {
          status: 401,
          headers: CORS_HEADERS
        });
      }

      const result = await registerCommands(env);

      return new Response(
        result.ok
          ? "Discord commands registered!"
          : await result.text(),
        {
          status: result.ok ? 200 : 500,
          headers: CORS_HEADERS
        }
      );
    }

    if (request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }

    const body = await request.text();

    if (!await verifyDiscord(request, body, env.DISCORD_PUBLIC_KEY)) {
      return new Response("Invalid request signature", { status: 401 });
    }

    const interaction = JSON.parse(body);

    if (interaction.type === 1) {
      return Response.json({ type: 1 });
    }

    if (interaction.type === 2) {
      ctx.waitUntil(processCommand(interaction, env));
      return Response.json({ type: 5 });
    }

    return new Response("Unsupported interaction", { status: 400 });
  }
};
