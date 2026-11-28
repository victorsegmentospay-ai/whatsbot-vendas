// Notificações push para o app do celular (PWA).
// O bot envia direto para o serviço de push do celular (Apple/Google), então as
// notificações chegam mesmo com o app fechado e mesmo quando o túnel muda de endereço.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import webpush from 'web-push';
import { setting, saveSettings } from './config.js';

const DATA = path.resolve('data');
const DEVICES = path.join(DATA, 'app-aparelhos.json');
const EVENTS = path.join(DATA, 'app-eventos.json');
export const APP_URL = 'https://victorsegmentospay-ai.github.io/whatsbot-vendas/';

const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const write = (f, v) => { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };

/** Chaves VAPID e token do app: geradas uma vez e guardadas nas configurações. */
export function appKeys() {
  let pub = setting('VAPID_PUBLIC_KEY');
  let priv = setting('VAPID_PRIVATE_KEY');
  let token = setting('APP_TOKEN');
  const patch = {};
  if (!pub || !priv) { const k = webpush.generateVAPIDKeys(); pub = k.publicKey; priv = k.privateKey; patch.VAPID_PUBLIC_KEY = pub; patch.VAPID_PRIVATE_KEY = priv; }
  if (!token) { token = crypto.randomBytes(18).toString('base64url'); patch.APP_TOKEN = token; }
  if (Object.keys(patch).length) saveSettings(patch);
  return { pub, priv, token };
}

export function checkToken(t) {
  const { token } = appKeys();
  const a = Buffer.from(String(t || '')); const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const listDevices = () => read(DEVICES, []);

export function addDevice(sub, nome = '') {
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error('Inscrição de notificação inválida');
  const list = listDevices().filter((d) => d.sub.endpoint !== sub.endpoint);
  const id = crypto.createHash('sha1').update(sub.endpoint).digest('hex').slice(0, 10);
  list.push({ id, nome: String(nome || 'Celular').slice(0, 60), sub, criadoEm: Date.now() });
  write(DEVICES, list);
  return id;
}

export function removeDevice(id) { write(DEVICES, listDevices().filter((d) => d.id !== id)); }

export const listEvents = (limit = 100) => read(EVENTS, []).slice(-limit).reverse();

function logEvent(ev) {
  const list = read(EVENTS, []);
  list.push(ev);
  write(EVENTS, list.slice(-300));
}

/** Tipos: venda, mimo, chamada, quente, alerta, sistema, teste */
export async function notify(tipo, titulo, corpo, extra = {}) {
  const ev = { id: crypto.randomBytes(6).toString('hex'), tipo, titulo: String(titulo).slice(0, 120), corpo: String(corpo || '').slice(0, 400), em: Date.now(), ...extra };
  logEvent(ev);
  const devices = listDevices();
  if (!devices.length) return 0;
  const { pub, priv } = appKeys();
  webpush.setVapidDetails('mailto:alertas@whatsbot.local', pub, priv);
  const payload = JSON.stringify({ ...ev, base: process.env.PUBLIC_URL || '' });
  let ok = 0;
  const dead = [];
  await Promise.all(devices.map(async (d) => {
    try {
      await webpush.sendNotification(d.sub, payload, { TTL: 24 * 3600, urgency: ['venda', 'mimo', 'chamada'].includes(tipo) ? 'high' : 'normal' });
      ok += 1;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) dead.push(d.id);
      else console.warn(`⚠️  Push para ${d.nome}: ${e.statusCode || ''} ${e.body || e.message}`.slice(0, 200));
    }
  }));
  if (dead.length) write(DEVICES, listDevices().filter((d) => !dead.includes(d.id)));
  return ok;
}

/** Classifica um alerta de texto do bot em tipo + título para o app. */
export function classifyAlert(text) {
  const t = String(text);
  const first = t.split('\n')[0];
  if (/MIMO RECEBIDO/i.test(t)) return ['mimo', first.replace(/^🎁\s*/, '')];
  if (/CHAMADA VENDIDA|AGENDAR CHAMADA/i.test(t)) return ['chamada', first.replace(/^[📹📅]\s*/u, '')];
  if (/VENDA!/i.test(t)) return ['venda', first.replace(/^💰\s*/, '')];
  return ['alerta', first.replace(/^⚠️\s*/, '')];
}
