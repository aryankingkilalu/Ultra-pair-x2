const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function tryRequire(name) {
  try {
    return require(name);
  } catch (_) {
    return null;
  }
}

const dotenvMod = tryRequire('dotenv');
if (dotenvMod && typeof dotenvMod.config === 'function') {
  dotenvMod.config();
}

const { connectDatabase } = require('./database');

const PORT = Number(process.env.PORT) || 3000;

// Start HTTP server immediately using Node built-in http so Heroku web dyno never times out or crashes
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'ARYAN-MD', node: process.version }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('ARYAN-MD / TEDDY-XMD-ULTRA Bot server is running!');
});

server.on('error', (err) => {
  console.error('[WEB ERROR]', err.message);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[WEB] Listening on port ${PORT} (Node ${process.version})`);
});

const SESSION_DIR = path.join(__dirname, 'session');
if (!fs.existsSync(SESSION_DIR)) {
  fs.mkdirSync(SESSION_DIR, { recursive: true });
}

async function loadSessionFromEnv() {
  const sessionId = process.env.SESSION_ID;
  const credsPath = path.join(SESSION_DIR, 'creds.json');

  if (!sessionId || !sessionId.trim()) {
    console.log('[SESSION] SESSION_ID is not set. Add SESSION_ID in Heroku Config Vars.');
    return false;
  }

  try {
    let payload = sessionId.trim();
    if (payload.includes('~')) {
      payload = payload.slice(payload.lastIndexOf('~') + 1).trim();
    }

    const buf = Buffer.from(payload, 'base64');
    let jsonStr;

    try {
      jsonStr = zlib.gunzipSync(buf).toString('utf-8');
    } catch (_) {
      try {
        jsonStr = zlib.inflateSync(buf).toString('utf-8');
      } catch (__) {
        jsonStr = buf.toString('utf-8');
      }
    }

    JSON.parse(jsonStr);
    fs.writeFileSync(credsPath, jsonStr, 'utf-8');
    console.log('[SESSION] Session credentials saved to session/creds.json');
    return true;
  } catch (err) {
    console.error('[SESSION ERROR] Could not parse SESSION_ID:', err.message);
    return false;
  }
}

async function startWhatsApp() {
  await connectDatabase();
  await loadSessionFromEnv();

  const baileysMod = tryRequire('@whiskeysockets/baileys');
  const pinoMod = tryRequire('pino');

  if (!baileysMod || typeof baileysMod.default !== 'function') {
    console.log('[WA] Baileys package not installed in node_modules yet; web server remains active.');
    return;
  }

  const makeWASocket = baileysMod.default;
  const {
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    makeCacheableSignalKeyStore,
    jidNormalizedUser,
  } = baileysMod;

  const logger = pinoMod ? pinoMod({ level: 'silent' }) : undefined;
  const { state, saveCreds } = await useMultiFileAuthState(SESSION_DIR);

  let version;
  if (typeof fetchLatestBaileysVersion === 'function') {
    try {
      const vRes = await fetchLatestBaileysVersion();
      version = vRes.version;
    } catch (_) {}
  }

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    ...(logger ? { logger } : {}),
    printQRInTerminal: false,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore ? makeCacheableSignalKeyStore(state.keys, logger) : state.keys,
    },
    browser: ['ARYAN-MD', 'Chrome', '1.0.0'],
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = code !== DisconnectReason?.loggedOut;
      console.log(`[WA] Connection closed (${code || 'unknown'}). Reconnect: ${shouldReconnect}`);
      if (shouldReconnect) {
        setTimeout(startWhatsApp, 5000);
      } else {
        console.log('[WA] Logged out. Generate a fresh SESSION_ID.');
      }
    } else if (connection === 'open') {
      console.log('[WA] Connected successfully!');
      try {
        const me = jidNormalizedUser ? jidNormalizedUser(sock.user.id) : sock.user.id;
        await sock.sendMessage(me, {
          text: '*ARYAN-MD Connected!*\n\nBot is online on Heroku with PostgreSQL (Neon).',
        });
      } catch (_) {}
    }
  });

  sock.ev.on('messages.upsert', async (m) => {
    try {
      const msg = m.messages && m.messages[0];
      if (!msg || !msg.message || msg.key.fromMe) return;

      const body =
        msg.message.conversation ||
        msg.message.extendedTextMessage?.text ||
        '';
      const prefix = process.env.PREFIX || '.';
      if (!body.startsWith(prefix)) return;

      const args = body.slice(prefix.length).trim().split(/\s+/);
      const cmd = (args.shift() || '').toLowerCase();
      const from = msg.key.remoteJid;

      if (cmd === 'ping') {
        const t0 = Date.now();
        const sent = await sock.sendMessage(from, { text: 'Pinging...' }, { quoted: msg });
        const ms = Date.now() - t0;
        await sock.sendMessage(from, { text: `*Pong!* 🏓\nSpeed: *${ms}ms*`, edit: sent.key });
      } else if (cmd === 'alive' || cmd === 'menu') {
        await sock.sendMessage(from, {
          text: `*ARYAN-MD* is active!\nPrefix: *${prefix}*\nCommands: *${prefix}ping*, *${prefix}alive*`,
        }, { quoted: msg });
      }
    } catch (err) {
      console.error('[MSG ERROR]', err.message);
    }
  });
}

startWhatsApp().catch((err) => {
  console.error('[BOT ERROR]', err.message);
});

process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT]', err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED]', reason);
});
