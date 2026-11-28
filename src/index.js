import fs from 'node:fs';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  jidNormalizedUser,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';
import { config, isWithinWorkHours } from './config.js';
import { generateReply } from './ai.js';
import { getPlan, brl } from './plans.js';
import { createCharge, newRef } from './payments.js';
import { startServer } from './server.js';
import { startTunnel } from './tunnel.js';
import crypto from 'node:crypto';
import { setting, saveSettings, loadSettings } from './config.js';
import * as store from './store.js';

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
      try { fs.rmSync(LOCK_FILE); } catch {} // trava velha: remove e tenta de novo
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
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));

const logger = pino({ level: 'silent' });
const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FOREVER = 100 * 365 * 24 * 3600 * 1000;

const START_TS = Math.floor(Date.now() / 1000);
const botSentIds = new Set(); // ids das mensagens que o próprio bot enviou
const savedContacts = new Set(); // contatos salvos na agenda (para ONLY_UNKNOWN_CONTACTS)
const buffers = new Map(); // jid -> { texts: [], timer }
const busy = new Set(); // chats com resposta em andamento
const status = { state: 'iniciando', qr: null, me: null, since: Date.now(), tunnelUrl: null };

let sock;

// ---------- utilidades ----------
function extractText(msg) {
  const m = msg.message;
  if (!m) return null;
  const inner = m.ephemeralMessage?.message || m.viewOnceMessage?.message || m.viewOnceMessageV2?.message || m;
  if (inner.conversation) return inner.conversation;
  if (inner.extendedTextMessage?.text) return inner.extendedTextMessage.text;
  if (inner.imageMessage) return `[imagem] ${inner.imageMessage.caption || ''}`.trim();
  if (inner.videoMessage) return `[vídeo] ${inner.videoMessage.caption || ''}`.trim();
  if (inner.audioMessage) return '[áudio]';
  if (inner.documentMessage) return `[documento] ${inner.documentMessage.fileName || ''}`.trim();
  if (inner.stickerMessage) return '[figurinha]';
  if (inner.locationMessage) return '[localização]';
  if (inner.contactMessage) return '[contato]';
  if (inner.buttonsResponseMessage) return inner.buttonsResponseMessage.selectedDisplayText;
  if (inner.listResponseMessage) return inner.listResponseMessage.title;
  return null; // reações, protocolos, etc.
}

function phoneOf(key) {
  const pn = [key.remoteJidAlt, key.remoteJid].filter(Boolean).find((j) => j.endsWith('@s.whatsapp.net'));
  return pn ? pn.split('@')[0] : '';
}

function ignoredJid(jid) {
  return !jid || isJidGroup(jid) || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid);
}

async function send(jid, text) {
  if (!sock || status.state !== 'conectado') throw new Error('WhatsApp desconectado');
  const sent = await sock.sendMessage(jid, { text });
  if (sent?.key?.id) botSentIds.add(sent.key.id);
  return sent;
}

async function typeAndSend(jid, text) {
  const typingMs = Math.min(8000, Math.max(1500, text.length * 45));
  try {
    await sock.presenceSubscribe(jid);
    await sock.sendPresenceUpdate('composing', jid);
  } catch { /* presença é opcional */ }
  await sleep(typingMs);
  try { await sock.sendPresenceUpdate('paused', jid); } catch {}
  await send(jid, text);
}

async function alertOwner(text) {
  if (!config.ownerNumber) return;
  try {
    await send(`${config.ownerNumber}@s.whatsapp.net`, text);
  } catch (e) {
    log('⚠️  Falha ao alertar o dono:', e.message);
  }
}

const contactLabel = (chat, jid) => `${chat.name || 'Sem nome'} (${chat.phone || jid})`;

// ---------- verificação de idade ----------
const YES = /^\s*(s|sim|ss|simm+|tenho|confirmo|claro|com certeza|yes|y|maior|\+?18|1[89]|[2-9]\d)\b/i;
const NO = /^\s*(n|n[aã]o|nao|nop|menor|sou menor|tenho 1[0-7]|1[0-7]|no)(?![a-z0-9])/i;

/** @returns {boolean} true se a mensagem pode seguir para a IA */
async function ageGate(jid, chat, text) {
  if (!config.ageGate || chat.age === 'ok') return true;
  if (chat.age === 'bloqueado') return false;

  if (chat.age === 'perguntado') {
    if (NO.test(text)) {
      store.updateChat(jid, { age: 'bloqueado', pausedUntil: Date.now() + FOREVER });
      store.logLead(jid, 'bloqueado_idade', text.slice(0, 200));
      log(`⛔ ${contactLabel(chat, jid)} não confirmou maioridade — bloqueado`);
      await typeAndSend(jid, config.ageGateDenyMessage);
      return false;
    }
    if (YES.test(text)) {
      store.updateChat(jid, { age: 'ok' });
      log(`✅ ${contactLabel(chat, jid)} confirmou 18+`);
      const first = chat.firstMessage;
      if (first) enqueue(jid, first);
      enqueue(jid, '(confirmei que tenho 18 anos ou mais)');
      return false; // a confirmação já foi enfileirada acima
    }
    await typeAndSend(jid, 'Só preciso que você confirme: tem 18 anos ou mais? Responda *SIM* ou *NÃO* 🙂');
    return false;
  }

  // primeira mensagem: pergunta a idade
  store.updateChat(jid, { age: 'perguntado', firstMessage: text.slice(0, 500) });
  await typeAndSend(jid, config.ageGateMessage);
  return false;
}

// ---------- checkout ----------
async function sendCheckout(jid, planId) {
  const chat = store.getChat(jid);
  const plan = getPlan(planId);
  if (!plan) {
    log(`⚠️  IA pediu checkout de plano inexistente: ${planId}`);
    await alertOwner(`⚠️ O bot tentou vender o plano "${planId}", que não existe. Confira os planos no painel. Contato: ${contactLabel(chat, jid)}`);
    return;
  }
  const ref = newRef();
  try {
    const charge = await createCharge(plan, { ref, phone: chat.phone, name: chat.name });
    store.createOrder({ ref, jid, planId: plan.id, plano: plan.nome, valor: plan.preco, phone: chat.phone, name: chat.name, link: charge.link || null, gatewayId: charge.gatewayId || null, webhookToken: charge.webhookToken || null });
    const fill = (t) => t.replaceAll('{plano}', plan.nome).replaceAll('{preco}', brl(plan.preco)).replaceAll('{link}', charge.link || '');
    if (charge.link) await typeAndSend(jid, fill(config.checkoutMessage));
    if (charge.pix) {
      if (!charge.link) await typeAndSend(jid, fill(config.pixMessage));
      if (charge.qrImage) {
        try {
          const sent = await sock.sendMessage(jid, { image: { url: charge.qrImage }, caption: 'QR Code do Pix' });
          if (sent?.key?.id) botSentIds.add(sent.key.id);
        } catch (e) { log('⚠️  Não consegui enviar a imagem do QR:', e.message); }
      }
      await send(jid, charge.pix);
    }
    store.pushHistory(jid, 'assistant', `[link de pagamento do plano ${plan.nome} enviado]`, config.historyLimit);
    log(`🧾 Cobrança ${ref} criada: ${plan.nome} ${brl(plan.preco)} → ${contactLabel(chat, jid)}`);
  } catch (e) {
    log('❌ Falha ao gerar cobrança:', e.message);
    await typeAndSend(jid, 'Tive um probleminha pra gerar seu link agora 😕 Já já te mando, tá?');
    await alertOwner(`⚠️ Falha ao gerar cobrança do plano ${plan.nome} para ${contactLabel(chat, jid)}: ${e.message}`);
  }
}

async function onPaid(order) {
  const plan = getPlan(order.planId);
  const chat = store.getChat(order.jid);
  store.updateOrder(order.ref, { status: 'pago', paidAt: Date.now() });
  store.updateChat(order.jid, { status: 'comprou' });
  store.logLead(order.jid, 'pago', `${order.plano} ${brl(order.valor)} (${order.ref})`);
  log(`💰 PAGO: ${order.plano} ${brl(order.valor)} — ${contactLabel(chat, order.jid)}`);
  const entrega = plan?.entrega || 'Pagamento confirmado! 🎉 Em instantes te envio seu acesso.';
  try {
    await typeAndSend(order.jid, entrega);
    store.pushHistory(order.jid, 'assistant', entrega, config.historyLimit);
    store.updateOrder(order.ref, { entregue: true });
  } catch (e) {
    log('❌ Falha ao entregar acesso:', e.message);
    store.updateOrder(order.ref, { entregue: false, erroEntrega: e.message });
  }
  await alertOwner(`💰 VENDA! ${order.plano} — ${brl(order.valor)}\nCliente: ${contactLabel(chat, order.jid)}`);
}

// ---------- fluxo de resposta ----------
function enqueue(jid, text) {
  const buf = buffers.get(jid) || { texts: [], timer: null };
  buf.texts.push(text);
  clearTimeout(buf.timer);
  buf.timer = setTimeout(() => flush(jid), config.debounceMs);
  buffers.set(jid, buf);
}

async function flush(jid) {
  if (busy.has(jid)) {
    const buf = buffers.get(jid);
    if (buf) buf.timer = setTimeout(() => flush(jid), 2000);
    return;
  }
  const buf = buffers.get(jid);
  buffers.delete(jid);
  if (!buf?.texts.length) return;
  if (store.isPaused(jid)) return;

  busy.add(jid);
  try {
    const chat = store.getChat(jid);
    const incoming = buf.texts.join('\n');
    store.pushHistory(jid, 'user', incoming, config.historyLimit);

    const { parts, status: leadStatus, human, minor, checkout, provider } = await generateReply(store.getChat(jid).history, chat.name);
    if (store.isPaused(jid)) return; // você assumiu enquanto a IA pensava

    for (const part of parts) await typeAndSend(jid, part);
    if (parts.length) store.pushHistory(jid, 'assistant', parts.join('\n\n'), config.historyLimit);
    log(`🤖 [${provider}] respondeu ${contactLabel(chat, jid)}`);

    if (minor) {
      store.updateChat(jid, { age: 'bloqueado', pausedUntil: Date.now() + FOREVER, status: 'bloqueado' });
      store.logLead(jid, 'bloqueado_menor', incoming.slice(0, 200));
      log(`⛔ ${contactLabel(chat, jid)} indicou ser menor — bloqueado`);
      return;
    }
    if (checkout) await sendCheckout(jid, checkout);

    const label = contactLabel(chat, jid);
    if (leadStatus && leadStatus !== chat.status && chat.status !== 'comprou') {
      store.updateChat(jid, { status: leadStatus });
      store.logLead(jid, leadStatus, incoming.slice(0, 200));
      if (leadStatus === 'quente') await alertOwner(`🔥 Lead QUENTE: ${label}\nÚltima msg: "${incoming.slice(0, 300)}"`);
    }
    if (human) {
      store.pause(jid, config.humanPauseMs);
      store.logLead(jid, 'pediu_humano', incoming.slice(0, 200));
      log(`🙋 ${label} precisa de humano — bot pausado nesse chat`);
      await alertOwner(`🙋 ${label} precisa de atendimento humano. O bot pausou nesse chat.\nPara reativar, mande *!bot* na conversa ou use o painel.`);
    }
  } catch (e) {
    log('❌ Erro ao responder', jid, e.message);
    await alertOwner(`⚠️ O bot falhou ao responder ${jid}: ${e.message}`);
  } finally {
    busy.delete(jid);
  }
}

async function handleOwnMessage(msg, jid, text) {
  if (botSentIds.has(msg.key.id)) return;
  const cmd = (text || '').trim().toLowerCase();
  if (cmd === '!bot' || cmd === '!pausar') {
    if (cmd === '!bot') store.resume(jid); else store.pause(jid, FOREVER);
    log(cmd === '!bot' ? `▶️  Bot reativado em ${jid}` : `⏸️  Bot pausado em ${jid}`);
    try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
    return;
  }
  if (text) {
    store.pause(jid, config.humanPauseMs);
    buffers.delete(jid);
    store.pushHistory(jid, 'assistant', text, config.historyLimit);
    log(`👤 Você respondeu ${jid} — bot pausado por ${config.humanPauseMs / 3600000}h`);
  }
}

async function onMessages({ messages, type }) {
  for (const msg of messages) {
    const jid = msg.key.remoteJid;
    if (ignoredJid(jid)) continue;
    if (Number(msg.messageTimestamp) < START_TS - 30) continue; // ignora histórico antigo
    const text = extractText(msg);

    if (msg.key.fromMe) {
      await handleOwnMessage(msg, jid, text);
      continue;
    }
    if (type !== 'notify' || !text) continue;

    const phone = phoneOf(msg.key);
    if (config.ownerNumber && phone === config.ownerNumber) continue; // não responde o dono

    const chat = store.getChat(jid);
    store.updateChat(jid, { name: msg.pushName || chat.name, phone: phone || chat.phone });

    if (config.onlyUnknown && savedContacts.has(jidNormalizedUser(jid))) continue;
    if (store.isPaused(jid)) continue;
    if (!isWithinWorkHours()) continue;

    log(`💬 ${msg.pushName || jid}: ${text.slice(0, 80)}`);
    try { await sock.readMessages([msg.key]); } catch {}
    if (chat.status === 'novo') {
      store.updateChat(jid, { status: 'frio' });
      store.logLead(jid, 'novo', text.slice(0, 200));
    }
    try {
      if (!(await ageGate(jid, store.getChat(jid), text))) continue;
    } catch (e) {
      log('❌ Erro na verificação de idade:', e.message);
      continue;
    }
    enqueue(jid, text);
  }
}

// ---------- conexão ----------
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  status.state = 'conectando';
  sock = makeWASocket({
    version,
    auth: state,
    logger,
    browser: Browsers.macOS('Desktop'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      status.state = 'qr';
      status.qr = await QRCode.toDataURL(qr, { margin: 1, width: 320 }).catch(() => null);
      console.log(`\n📱 Escaneie o QR Code (aqui ou no painel http://localhost:${config.port}): WhatsApp > Aparelhos conectados > Conectar aparelho\n`);
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') {
      Object.assign(status, { state: 'conectado', qr: null, me: sock.user?.id?.split(':')[0] || null, since: Date.now() });
      log('✅ Conectado! Bot rodando. Ctrl+C para parar.');
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      status.state = 'desconectado';
      if (code === DisconnectReason.loggedOut) {
        log('🚪 Sessão desconectada no celular. Gerando novo QR...');
        fs.rmSync('auth', { recursive: true, force: true });
      } else {
        log(`🔌 Conexão caiu (código ${code}). Reconectando...`);
      }
      setTimeout(start, 3000);
    }
  });

  const addContacts = (list) => list.forEach((c) => c.name && savedContacts.add(jidNormalizedUser(c.id)));
  sock.ev.on('contacts.upsert', addContacts);
  sock.ev.on('contacts.update', addContacts);

  sock.ev.on('messages.upsert', (ev) => onMessages(ev).catch((e) => log('❌', e.message)));
}

process.on('unhandledRejection', (e) => log('❌ Erro não tratado:', e?.message || e));

startServer({
  getStatus: () => ({ ...status, aiConfigured: config.hasAnyKey }),
  onPaid,
  pauseChat: (jid) => store.pause(jid, FOREVER),
  resumeChat: (jid) => store.resume(jid),
});
// Segredo do webhook: gera um automaticamente se não existir
if (!setting('WEBHOOK_SECRET')) saveSettings({ WEBHOOK_SECRET: crypto.randomBytes(18).toString('base64url') });

// Endereço público automático (túnel) quando não há PUBLIC_URL fixa.
// Verifica a cada 15s: se você ativar a OmegaPay no painel, o túnel abre sozinho.
let tunnel = null;
const ENV_PUBLIC_URL = process.env.PUBLIC_URL || '';
function ensureTunnel() {
  // URL fixa = a que você definiu no painel ou no .env (não a do próprio túnel)
  const fixedUrl = (loadSettings().PUBLIC_URL || '') || ENV_PUBLIC_URL;
  const wanted = !fixedUrl && setting('AUTO_TUNNEL', 'true').toLowerCase() !== 'false'
    && setting('PAYMENT_MODE', 'omegapay').toLowerCase() !== 'link';
  if (wanted && !tunnel) {
    tunnel = startTunnel(config.port, (url) => {
      status.tunnelUrl = url;
      process.env.PUBLIC_URL = url || ENV_PUBLIC_URL;
    });
  } else if (!wanted && tunnel) {
    tunnel.stop();
    tunnel = null;
    status.tunnelUrl = null;
    process.env.PUBLIC_URL = ENV_PUBLIC_URL;
  }
}
ensureTunnel();
setInterval(ensureTunnel, 15000);

if (!config.hasAnyKey) log('⚠️  Nenhuma chave de IA configurada. Abra o painel e cole sua chave grátis da Groq.');
start();
