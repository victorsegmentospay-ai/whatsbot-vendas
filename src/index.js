import fs from 'node:fs';
import crypto from 'node:crypto';
import { config, setting, saveSettings, loadSettings } from './config.js';
import { startServer } from './server.js';
import { startTunnel } from './tunnel.js';
import { loadAgents, stopAll } from './agents.js';

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);

// ---------- impede duas cópias rodando ao mesmo tempo ----------
const LOCK_FILE = 'data/bot.pid';
fs.mkdirSync('data', { recursive: true });
function takeLock() {
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: 'wx' }); // criação exclusiva (atômica)
      return true;
    } catch {
      let other = 0;
      try { other = Number(fs.readFileSync(LOCK_FILE, 'utf8')); } catch {}
      try { if (other) { process.kill(other, 0); return false; } } catch { /* processo morto */ }
      try { fs.rmSync(LOCK_FILE); } catch {}
    }
  }
  return false;
}
if (!takeLock()) {
  console.error('⚠️  O bot já está rodando em outra janela. Feche esta: só pode haver uma cópia aberta.');
  process.exit(3);
}
const releaseLock = () => { try { if (Number(fs.readFileSync(LOCK_FILE, 'utf8')) === process.pid) fs.rmSync(LOCK_FILE); } catch {} };
process.on('exit', releaseLock);
let exiting = false;
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, async () => {
    if (exiting) return;
    exiting = true;
    await Promise.race([stopAll(), new Promise((r) => setTimeout(r, 3000))]);
    process.exit(0);
  });
}
process.on('unhandledRejection', (e) => log('❌ Erro não tratado:', e?.message || e));

// ---------- segredo do webhook ----------
if (!setting('WEBHOOK_SECRET')) saveSettings({ WEBHOOK_SECRET: crypto.randomBytes(18).toString('base64url') });

// ---------- túnel público automático ----------
const net = { tunnelUrl: null };
let tunnel = null;
const ENV_PUBLIC_URL = process.env.PUBLIC_URL || '';
function ensureTunnel() {
  const fixedUrl = (loadSettings().PUBLIC_URL || '') || ENV_PUBLIC_URL;
  const wanted = !fixedUrl && setting('AUTO_TUNNEL', 'true').toLowerCase() !== 'false'
    && setting('PAYMENT_MODE', 'omegapay').toLowerCase() !== 'link';
  if (wanted && !tunnel) {
    tunnel = startTunnel(config.port, (url) => {
      net.tunnelUrl = url;
      process.env.PUBLIC_URL = url || ENV_PUBLIC_URL;
    });
  } else if (!wanted && tunnel) {
    tunnel.stop();
    tunnel = null;
    net.tunnelUrl = null;
    process.env.PUBLIC_URL = ENV_PUBLIC_URL;
  }
}

// ---------- inicia ----------
startServer({ net });
ensureTunnel();
setInterval(ensureTunnel, 15000);
if (!config.hasAnyKey) log('⚠️  Nenhuma chave de IA configurada. Abra o painel e cole sua chave grátis da Groq.');
const agents = await loadAgents();
log(`🤖 ${agents.length} agente(s): ${agents.map((a) => a.name).join(', ')}`);
