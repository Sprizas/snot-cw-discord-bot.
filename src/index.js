
const DISCORD_API = "https://discord.com/api/v10";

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
    console.error("Signature verification error:", error.message);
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
    // Retrieve Google Apps Script data
    const apiUrl = `${env.APPS_SCRIPT_URL}?api=stats`;
    const response = await fetch(apiUrl);

    console.log("APPS SCRIPT STATUS:", response.status);
    console.log(
      "APPS SCRIPT CONTENT TYPE:",
      response.headers.get("content-type")
    );

    const responseText = await response.text();

    console.log(
      "APPS SCRIPT RESPONSE:",
      responseText.slice(0, 1000)
    );

    if (!response.ok) {
      throw new Error(`Apps Script HTTP ${response.status}`);
    }

    let data;

    try {
      data = JSON.parse(responseText);
    } catch (error) {
      throw new Error(
        "Apps Script did not return valid JSON: " + error.message
      );
    }

    if (data.ready === false) {
      return reply("Clan data is not ready yet. Please try again later.");
    }

    const members = data.members || data.leaderboard || [];

    if (!Array.isArray(members)) {
      throw new Error("Apps Script returned an invalid members list.");
    }

    const search = String(name).toLowerCase();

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
      return reply(
        `🏆 ${member.displayName || member.username} is ranked #${rank} in SNOT.`
      );
    }

    if (command === "hourly") {
      return reply(
        hourly == null
          ? "Hourly gain is not available yet."
          : `📈 ${member.displayName || member.username} gained ${Number(hourly).toLocaleString()} points in the last hour.`
      );
    }

    return reply(
      `📊 SNOT Member Stats: ${member.displayName || member.username}\n` +
      `🏆 Rank: #${rank}\n` +
      `⭐ Points: ${Number(points).toLocaleString()}\n` +
      `📈 Hourly gain: ${hourly == null ? "Collecting data" : Number(hourly).toLocaleString()}\n` +
      `📅 Daily gain: ${daily == null ? "Collecting data" : Number(daily).toLocaleString()}`
    );

  } catch (error) {
    console.error("COMMAND ERROR:", error.message || String(error));
    return reply("Something went wrong while retrieving clan stats. Try again later.");
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Browser health check
    if (url.pathname === "/" && request.method === "GET") {
      return new Response("SNOT CW Discord Bot is running.");
    }

    // Register slash commands
    if (url.pathname === "/register" && request.method === "POST") {
      if (request.headers.get("X-Setup-Key") !== env.SETUP_SECRET) {
        return new Response("Unauthorized", { status: 401 });
      }

      const result = await registerCommands(env);

      return new Response(
        result.ok ? "Discord commands registered!" : await result.text(),
        { status: result.ok ? 200 : 500 }
      );
    }

    // Discord interactions
    if (request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }

    const body = await request.text();

    if (!await verifyDiscord(request, body, env.DISCORD_PUBLIC_KEY)) {
      console.error("Discord signature verification failed.");
      return new Response("Invalid request signature", { status: 401 });
    }

    const interaction = JSON.parse(body);

    console.log("DISCORD INTERACTION TYPE:", interaction.type);

    // Discord PING verification
    if (interaction.type === 1) {
      return Response.json({ type: 1 });
    }

    // Slash commands
    if (interaction.type === 2) {
      return handleCommand(interaction, env);
    }

    return new Response("Unsupported interaction", { status: 400 });
  }
};
