
const DISCORD_API = "https://discord.com/api/v10";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Setup-Key"
};

const COMMANDS = [
  {
    name: "rank",
    description: "Check a clan member's position",
    options: [{
      name: "name",
      description: "Roblox username or display name",
      type: 3,
      required: true
    }]
  },
  {
    name: "hourly",
    description: "Check a clan member's hourly gain",
    options: [{
      name: "name",
      description: "Roblox username or display name",
      type: 3,
      required: true
    }]
  },
  {
    name: "stats",
    description: "Check a clan member's full stats",
    options: [{
      name: "name",
      description: "Roblox username or display name",
      type: 3,
      required: true
    }]
  }
];

function hexToBytes(hex) {
  return new Uint8Array(
    hex.match(/.{1,2}/g).map(byte => parseInt(byte, 16))
  );
}

async function verifyDiscord(request, body, publicKey) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");

  if (!signature || !timestamp) return false;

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
  } catch {
    return false;
  }
}

async function registerCommands(env) {
  return await fetch(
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

function reply(content) {
  return Response.json({
    type: 4,
    data: {
      content,
      flags: 64
    }
  });
}

async function handleCommand(interaction, env) {
  const command = interaction.data.name;
  const name = interaction.data.options?.[0]?.value;

  if (!name) {
    return reply("Please enter a Roblox username or display name.");
  }

  try {
    const response = await fetch(`${env.APPS_SCRIPT_URL}?api=stats`);

    if (!response.ok) {
      return reply("Could not retrieve clan stats. Try again later.");
    }

    const data = await response.json();

    const members = data.members || data.leaderboard || [];

    const search = name.toLowerCase();

    const matches = members.filter(member => {
      const username = String(member.username || "").toLowerCase();
      const displayName = String(member.displayName || "").toLowerCase();

      return username === search || displayName === search;
    });

    if (matches.length === 0) {
      return reply(`I couldn't find ${name} in the SNOT clan leaderboard.`);
    }

    if (matches.length > 1) {
      return reply(
        `Multiple members match ${name}. Please use their exact Roblox username.`
      );
    }

    const member = matches[0];

    const rank = member.rank ?? "Unknown";
    const points = member.points ?? 0;
    const hourly = member.hourlyGain;
    const daily = member.dailyGain;

    if (command === "rank") {
      return reply(`🏆 ${member.displayName} is ranked #${rank} in SNOT.`);
    }

    if (command === "hourly") {
      return reply(
        hourly === null || hourly === undefined
          ? "Hourly gain is not available yet."
          : `📈 ${member.displayName} gained ${Number(hourly).toLocaleString()} points in the last hour.`
      );
    }

    return reply(
      `📊 SNOT Member Stats: ${member.displayName}\n` +
      `🏆 Rank: #${rank}\n` +
      `⭐ Points: ${Number(points).toLocaleString()}\n` +
      `📈 Hourly gain: ${hourly == null ? "Collecting data" : Number(hourly).toLocaleString()}\n` +
      `📅 Daily gain: ${daily == null ? "Collecting data" : Number(daily).toLocaleString()}`
    );

  } catch (error) {
    return reply("Something went wrong while retrieving clan stats. Try again later.");
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS
      });
    }

    if (url.pathname === "/") {
      return new Response("SNOT CW Discord Bot is running.", {
        headers: CORS_HEADERS
      });
    }

    if (url.pathname === "/register" && request.method === "POST") {
      if (request.headers.get("X-Setup-Key") !== env.SETUP_SECRET) {
        return new Response("Unauthorized", {
          status: 401,
          headers: CORS_HEADERS
        });
      }

      const result = await registerCommands(env);

      return new Response(
        result.ok ? "Discord commands registered!" : await result.text(),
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
console.log("DISCORD INTERACTION TYPE:", interaction.type);
console.log("DISCORD INTERACTION:", JSON.stringify(interaction));
    if (interaction.type === 1) {
      return Response.json({ type: 1 });
    }

    if (interaction.type === 2) {
      return handleCommand(interaction, env);
    }

    return new Response("Unsupported interaction", { status: 400 });
  }
};
