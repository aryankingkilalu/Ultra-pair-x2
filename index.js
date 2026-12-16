'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const axios = require('axios');
const AdmZip = require('adm-zip');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT) || 3000;
const WORK_ROOT = path.join(__dirname, '.runtime_bot');
const BUNDLE_URL = 'https://github.com/adev58285-star/ARYAN-X-ultra-/archive/refs/heads/main.zip';
const BUNDLE_DIR = path.join(WORK_ROOT, 'ARYAN-X-ultra--main');
const ENV_PATH = path.join(__dirname, '.env');

function getSessionId() {
  return String(process.env.SESSION_ID || '').trim().replace(/^['"]|['"]$/g, '').trim();
}

function syncEnv() {
  const sid = getSessionId();
  if (!fs.existsSync(ENV_PATH)) {
    try {
      fs.writeFileSync(ENV_PATH, `SESSION_ID=${sid}\n`, 'utf8');
    } catch (_) {}
  } else {
    try {
      const existing = fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/);
      for (const line of existing) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq > 0) {
          const k = trimmed.slice(0, eq).trim();
          const v = trimmed.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2').trim();
          if (!process.env[k] && v) process.env[k] = v;
        }
      }
      const activeSid = getSessionId();
      if (activeSid) {
        process.env.SESSION_ID = activeSid;
        const kept = existing.filter((l) => !/^SESSION_ID\s*=/.test(l.trim()));
        kept.push(`SESSION_ID=${activeSid}`);
        fs.writeFileSync(ENV_PATH, kept.join('\n').replace(/\n+$/, '\n'), 'utf8');
      }
    } catch (_) {}
  }
}

function applyCompatibilityFixes() {
  const sid = getSessionId();
  if (!fs.existsSync(BUNDLE_DIR)) return;

  if (sid) {
    try {
      const innerEnv = path.join(BUNDLE_DIR, '.env');
      let lines = [];
      if (fs.existsSync(innerEnv)) {
        lines = fs.readFileSync(innerEnv, 'utf8').split(/\r?\n/).filter((l) => !/^SESSION_ID\s*=/.test(l.trim()));
      }
      lines.push(`SESSION_ID=${sid}`);
      fs.writeFileSync(innerEnv, lines.join('\n').replace(/\n+$/, '\n'), 'utf8');
    } catch (_) {}
  }

  const innerIndex = path.join(BUNDLE_DIR, 'index.js');
  if (fs.existsSync(innerIndex)) {
    try {
      let src = fs.readFileSync(innerIndex, 'utf8');
      src = src.replace(/startsWith\(\s*['"]Aryan-X:~['"]\s*\)/g, 'match(/^ARYAN-X:?~?:?/i)');
      src = src.replace(/startsWith\(\s*['"]ARYAN-X:~['"]\s*\)/g, 'match(/^ARYAN-X:?~?:?/i)');
      src = src.replace(/\^Aryan-X:~(?!\/i)/g, '^ARYAN-X:~');
      if (src.includes('async function startTeddyxBot()')) {
        src = src.replace(/\bstartaryanxBot\b/g, 'startTeddyxBot');
        src = src.replace(/\bstartAryanxBot\b/g, 'startTeddyxBot');
      }
      src = src.replace(/Cleared bad SESSION_ID from \.env file\./g, 'Preserved SESSION_ID in .env file.');
      fs.writeFileSync(innerIndex, src, 'utf8');
    } catch (_) {}
  }

  const sessionServerFile = path.join(BUNDLE_DIR, 'utils', 'aryanDb', 'sessionServer.js');
  if (fs.existsSync(sessionServerFile)) {
    try {
      let ss = fs.readFileSync(sessionServerFile, 'utf8');
      ss = ss.replace(
        'process.env.TEDDY_SESSION_SERVER_URL',
        '(process.env.TEDDY_SESSION_SERVER_URL || process.env.SESSION_SERVER_URL || process.env.ARYAN_SESSION_SERVER_URL)'
      );
      fs.writeFileSync(sessionServerFile, ss, 'utf8');
    } catch (_) {}
  }
}

async function prepareBundle() {
  if (fs.existsSync(BUNDLE_DIR)) {
    applyCompatibilityFixes();
    return;
  }
  fs.mkdirSync(WORK_ROOT, { recursive: true });
  const zipFile = path.join(WORK_ROOT, 'bundle.zip');
  const res = await axios({ url: BUNDLE_URL, method: 'GET', responseType: 'stream' });
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(zipFile);
    res.data.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
  });
  new AdmZip(zipFile).extractAllTo(WORK_ROOT, true);
  if (fs.existsSync(zipFile)) fs.unlinkSync(zipFile);
  applyCompatibilityFixes();
}

function startWebListener() {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'ARYAN-X BOT' }));
  });
  srv.on('error', () => {});
  srv.listen(PORT, '0.0.0.0', () => {
    console.log(`[WEB] Listening on port ${PORT}`);
  });
}

async function main() {
  syncEnv();
  startWebListener();
  await prepareBundle();

  const sid = getSessionId();
  const childEnv = { ...process.env };
  if (sid) childEnv.SESSION_ID = sid;

  const child = spawn('node', ['index.js'], {
    cwd: BUNDLE_DIR,
    stdio: 'inherit',
    env: childEnv
  });

  child.on('close', (code) => {
    console.log(`[BOT] Exited with code ${code}`);
  });
}

main().catch((err) => {
  console.error('[FATAL]', err.message);
  process.exit(1);
});
