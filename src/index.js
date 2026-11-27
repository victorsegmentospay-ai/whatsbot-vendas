import fs from 'node:fs';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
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
import * as store from './store.js';

if (!config.hasAnyKey) {
  console.error('❌ Coloque pelo menos uma chave de IA no arquivo .env (GROQ_API_KEY é grátis: https://console.groq.com/keys).');
  process.exit(1);
}

const logger = pino({ level: 'silent' });
const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const START_TS = Math.floor(Date.now() / 1000);
const botSentIds = new Set(); // ids das mensagens que o próprio bot enviou
const savedContacts = new Set(); // contatos salvos na agenda (para ONLY_UNKNOWN_CONTACTS)
const buffers = new Map(); // jid -> { texts: [], timer }
const busy = new Set(); // chats com resposta em andamento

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
  const candidates = [key.remoteJidAlt, key.remoteJid].filter(Boolean);
  const pn = candidates.find((j) => j.endsWith('@s.whatsapp.net'));
  return pn ? pn.split('@')[0] : '';
}

function ignoredJid(jid) {
  return !jid || isJidGroup(jid) || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid);
}

async function send(jid, text) {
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
    // ainda respondendo: tenta de novo daqui a pouco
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
    store.pushHistory(jid, 'user', buf.texts.join('\n'), config.historyLimit);

    const { parts, status, human } = await generateReply(store.getChat(jid).history, chat.name);
    if (store.isPaused(jid)) return; // você assumiu enquanto a IA pensava

    for (const part of parts) await typeAndSend(jid, part);
    if (parts.length) store.pushHistory(jid, 'assistant', parts.join('\n\n'), config.historyLimit);

    const contact = `${chat.name || 'Sem nome'} (${chat.phone || jid})`;
    if (status && status !== chat.status) {
      store.updateChat(jid, { status });
      store.logLead(jid, status, buf.texts.join(' ').slice(0, 200));
      log(`📊 ${contact} → ${status}`);
      if (status === 'quente') await alertOwner(`🔥 Lead QUENTE: ${contact}\nÚltima msg: "${buf.texts.join(' ').slice(0, 300)}"`);
      if (status === 'comprou') await alertOwner(`💰 Lead diz que COMPROU: ${contact}`);
    }
    if (human) {
      store.pause(jid, config.humanPauseMs);
      store.logLead(jid, 'pediu_humano', buf.texts.join(' ').slice(0, 200));
      log(`🙋 ${contact} pediu humano — bot pausado nesse chat`);
      await alertOwner(`🙋 ${contact} precisa de atendimento humano. O bot pausou nesse chat.\nPara reativar, mande *!bot* na conversa dele.`);
    }
  } catch (e) {
    log('❌ Erro ao responder', jid, e.message);
    await alertOwner(`⚠️ O bot falhou ao responder ${jid}: ${e.message}`);
  } finally {
    busy.delete(jid);
  }
}

async function handleOwnMessage(msg, jid, text) {
  if (botSentIds.has(msg.key.id)) return; // mensagem do próprio bot
  const cmd = (text || '').trim().toLowerCase();
  if (cmd === '!bot' || cmd === '!pausar') {
    if (cmd === '!bot') store.resume(jid); else store.pause(jid, 365 * 24 * 3600 * 1000);
    log(cmd === '!bot' ? `▶️  Bot reativado em ${jid}` : `⏸️  Bot pausado em ${jid}`);
    try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
    return;
  }
  // Você respondeu manualmente: o bot sai de cena nesse chat.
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
    enqueue(jid, text);
  }
}

// ---------- conexão ----------
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  sock = makeWASocket({
    version,
    auth: state,
    logger,
    browser: Browsers.macOS('Desktop'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      console.log('\n📱 Escaneie o QR Code: WhatsApp > Aparelhos conectados > Conectar aparelho\n');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'open') log('✅ Conectado! Bot rodando. Ctrl+C para parar.');
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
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
start();
