// Um Agente = um número de WhatsApp com sua própria persona, oferta, planos,
// conversas e aprendizado. Vários agentes rodam no mesmo processo.
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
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
  downloadMediaMessage,
} from '@whiskeysockets/baileys';
import { transcribeAudio } from './transcribe.js';
import { makeConfig, setting, isWithinWorkHours, AGENT_FIELDS } from './config.js';
import { generateReply } from './ai.js';
import { getPlan, brl, plansForPrompt, minPrice, loadPlans, mimoMin } from './plans.js';
import { createCharge, newRef, validDocument, looksLikeDocument } from './payments.js';
import { createStore, orders } from './store.js';
import { loadLearning, learningCycle } from './learn.js';
import { previewsForPrompt, previewFile, loadPreviews } from './previews.js';
import { notify, classifyAlert } from './notify.js';

const logger = pino({ level: 'silent' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const FOREVER = 100 * 365 * 24 * 3600 * 1000;
const LEARN_EVERY_MS = 10 * 60 * 1000;

const YES = /^\s*(?:k+\s+|haha\s+)?(s|sim|ss|simm+|siim+|tenho|confirmo|claro|com certeza|obvio|óbvio|logico|lógico|aham|uhum|sou|sou sim|sou maior|yes|y|maior|\+?18|1[89]|[2-9]\d)\b/i;
// idade dita espontaneamente na conversa ("tenho 25 anos", "25 anos", "sou maior de idade")
/** Valor em reais digitado pelo lead ("20", "R$ 15,50", "uns 30 reais", "50 conto"). Ignora idade, horários e CPF. */
function parseMoney(text) {
  const t = String(text || '').toLowerCase();
  if (/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/.test(t) || t.length > 80) return null;
  const m = t.match(/r\$\s*(\d{1,4}(?:[.,]\d{1,2})?)/) || t.match(/(?:^|[^\d])(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:reais|real|conto|pila|contos|r\$)?(?![\d:h]|\s*(?:anos?|min|hora|h\b|%))/);
  if (!m) return null;
  const v = Number(m[1].replace(',', '.'));
  return v > 0 ? Math.round(v * 100) / 100 : null;
}
const CATCHUP_SECONDS = 12 * 3600;
const YES_BUY = /^(s|ss|sss|sim+|siim+|pode|pode sim|pode ss|pode ser|pode mandar|manda|mande|manda ai|manda aí|quero|quero sim|bora|fechado|fecho|fechou|claro|claro que sim|ok|okay|blz|beleza|vamos|vdd|com certeza|isso|aham|uhum|yes|demorou|partiu|top)\b/i;
const PIX_PLEASE = /(manda|mande|envia|gera|passa|me passa|pode mandar|quero)[^.?!]{0,20}\bpix\b|\bpix\b[^.?!]{0,12}(ai|aí|pf|por favor|agora)/i;
// mensagens automáticas (SMS de código, avisos de empresa): não são leads
const AUTOMATED = /(c[oó]digo de (confirma|verifica|acesso|seguran)|verification code|is your (code|verification)|n[aã]o compartilhe (este|esse|o) c[oó]digo|seu c[oó]digo [ée]|use o c[oó]digo|\bOTP\b)/i;
const pickOne = (arr) => arr[Math.floor(Math.random() * arr.length)];
const AGE_ASK_PREVIEW = ['hmm antes de te mostrar… você é maior de 18 né, lindo? 😏', 'pera… antes: vc já tem 18, né? 🙈', 'só me confirma uma coisinha antes: vc é maior de idade, né? 😘', 'antes de eu te mostrar… tem mais de 18 né, moço? 🤭', 'calma kkk primeiro me diz: vc é de maior, né? 😏'];
const AGE_ASK_PIX = ['te mando já já 😘 só me confirma que você é maior de 18, tá?', 'já vou te mandar! só preciso saber: vc tem 18 ou mais? 🙈', 'antes do pix, me confirma: vc é maior de idade, né? 😘', 'quase lá 😏 só me diz se vc tem mais de 18'];
const AGE_ASK_AGAIN = ['me confirma só isso que eu já continuo: você tem mais de 18? 🙈', 'só falta isso, amor: vc é maior de 18? 😘', 'me responde rapidinho: tem 18 ou mais? 🤭'];
const AD_OPENER = /quero ver (o |seu |teu )?conte[uú]do/i;
const OPENER_GREET = ['oii{n} 😏', 'oiee{n}, chegou na hora certa 🙈', 'aaa oi{n} 😘', 'oi oi{n} 🤭', 'eii{n}, que bom que vc veio 😈', 'oi lindo{n} 💋', 'opa{n} 😏 bem-vindo'];
const OPENER_TEASE = ['então toma um gostinho do que eu guardo… 🙈', 'separei uma coisinha pra vc ver primeiro 😏', 'olha só isso aqui… é só uma amostrinha 🔥', 'vou te mostrar um pouquinho, mas só pra vc hein 😘', 'pega essa prévia pra vc sentir o clima 😈'];
const OPENER_INVITE = ['quer ver uma coisinha que eu separei pra vc? 😏', 'tô com uma coisa aqui que vc vai gostar… quer ver? 🙈', 'quer que eu te mostre um gostinho do meu conteúdo? 😘', 'posso te mandar uma amostrinha? 🔥', 'quer ver o que eu ando gravando? 😈'];
const OPENER_NOPREV = ['tenho umas coisinhas guardadas que vc vai amar… quer que eu te conte? 😏', 'quer saber o que tem no meu cantinho? 🙈'];
const PREVIEW_INTRO = ['Então toma, só pra você 🙈', 'então olha… é só pra vc, hein 😏', 'ok, toma um gostinho 😘', 'aqui ó… não mostra pra ninguém 🤭', 'prontinho, só pra vc 🔥'];
const STATED_ADULT = /(tenho\s+(1[89]|[2-9]\d)\s*(anos)?\b|^\s*(1[89]|[2-9]\d)\s*anos?\s*[.!]*\s*$|sou maior( de idade)?\b|\bsou de maior\b)/i;
const STATED_MINOR = /(tenho\s+(1[0-7])\s*(anos)?\b|\b(1[0-7])\s*anos\b|sou menor( de idade)?\b|menor de idade)/i;
const NO = /^\s*(n|n[aã]o|nao|nop|menor|sou menor|tenho 1[0-7]|1[0-7]|no)(?![a-z0-9])/i;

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
  return null;
}

function phoneOf(key) {
  const pn = [key.remoteJidAlt, key.remoteJid].filter(Boolean).find((j) => j.endsWith('@s.whatsapp.net'));
  return pn ? pn.split('@')[0] : '';
}

const ignoredJid = (jid) => !jid || isJidGroup(jid) || isJidBroadcast(jid) || isJidStatusBroadcast(jid) || isJidNewsletter(jid);

export class Agent {
  constructor(id, dir) {
    this.id = id;
    this.dir = dir;
    this.authDir = path.join(dir, 'auth');
    this.settingsFile = path.join(dir, 'settings.json');
    this.settings = {};
    this.loadSettings();
    this.cfg = makeConfig((k, d = '') => {
      const v = this.settings[k];
      return v !== undefined && v !== '' ? v : setting(k, d);
    });
    this.store = createStore(dir);
    this.status = { state: 'parado', qr: null, me: null, since: Date.now() };
    this.botSentIds = new Set();
    this.savedContacts = new Set();
    this.buffers = new Map();
    this.busy = new Set();
    this.sock = null;
    this.stopped = true;
    this.startTs = Math.floor(Date.now() / 1000);
    this.learnTimer = null;
    this.learning = false;
  }

  // ---------- configuração ----------
  loadSettings() {
    try { this.settings = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')); } catch { this.settings = {}; }
    return this.settings;
  }

  saveSettings(patch) {
    for (const [k, v] of Object.entries(patch)) {
      if (!AGENT_FIELDS.includes(k) || v === null || v === undefined) continue;
      this.settings[k] = String(v);
    }
    fs.writeFileSync(this.settingsFile, JSON.stringify(this.settings, null, 2));
  }

  get name() { return this.cfg.botName; }

  log(...a) { console.log(new Date().toLocaleTimeString('pt-BR'), `[${this.name}]`, ...a); }

  readOferta() {
    try { return fs.readFileSync(path.join(this.dir, 'oferta.md'), 'utf8'); } catch { return ''; }
  }

  context(jid = null) {
    const chat = jid ? this.store.getChat(jid) : null;
    const sent = chat?.previews || [];
    const canPreview = !chat || sent.length < this.cfg.previewLimit;
    return {
      previas: canPreview ? previewsForPrompt(this.dir, sent) : '',
      botName: this.cfg.botName,
      persona: this.cfg.persona,
      oferta: this.readOferta(),
      planos: plansForPrompt(this.dir, { negotiation: this.cfg.negotiation, floor: this.cfg.negotiationMin }),
      negotiation: this.cfg.negotiation,
      playbook: this.cfg.learning ? loadLearning(this.dir).playbook : '',
      estilo: chat ? this.leadStyle(jid) : '',
      recentes: this.recentSaid(jid),
    };
  }

  /** Cada lead recebe um "jeito" próprio (apelidos, emojis, abertura), sorteado uma vez e mantido. */
  leadStyle(jid) {
    const chat = this.store.getChat(jid);
    if (!chat.estilo) {
      const pick = (arr, n) => [...arr].sort(() => Math.random() - 0.5).slice(0, n);
      chat.estilo = {
        apelidos: pick(['amor', 'lindo', 'gato', 'gatinho', 'bebê', 'meu bem', 'moço', 'delícia', 'vida', 'príncipe', 'safadinho', 'neném', 'gostoso', 'querido'], 3),
        emojis: pick(['😏', '🙈', '😘', '🔥', '😈', '🤭', '💋', '❤️', '🥰', '😜', '🫦', '✨', '😋', '🤤', '💕'], 4),
        tom: pick(['mais brincalhona, com risadas (kkk, aaa)', 'mais carinhosa e dengosa', 'mais provocante e direta', 'mais misteriosa, que deixa no ar', 'mais tímida que vai se soltando', 'mais animada, com muita energia'], 1)[0],
        escrita: pick(['escreve tudo em minúsculas', 'alonga palavras (aiiin, simmm)', 'usa bastante "vc", "tbm", "pq"', 'usa reticências para criar suspense', 'escreve frases bem curtinhas'], 2),
      };
      this.store.updateChat(jid, { estilo: chat.estilo }, false);
    }
    const e = chat.estilo;
    return `Com ESTE contato você é ${e.tom}; ${e.escrita.join(' e ')}. Apelidos preferidos com ele: ${e.apelidos.join(', ')}. Emojis preferidos com ele: ${e.emojis.join(' ')} (varie, nem sempre use).`;
  }

  /** Últimas frases enviadas para OUTROS leads, para a IA não repetir. */
  recentSaid(jid) {
    if (!this.saidLog) {
      // ao iniciar, carrega o que o bot já mandou nas conversas salvas
      const all = [];
      for (const [j, c] of Object.entries(this.store.allChats() || {})) {
        for (const m of (c.history || [])) {
          if (m.role !== 'assistant' || m.content.startsWith('[')) continue;
          for (const t of m.content.split(/\n+/)) if (t.trim().length > 12) all.push({ jid: j, text: t.trim().slice(0, 160), at: m.at || 0 });
        }
      }
      this.saidLog = all.sort((a, b) => a.at - b.at).slice(-120).map(({ jid: j, text }) => ({ jid: j, text }));
    }
    return (this.saidLog || []).filter((x) => x.jid !== jid).slice(-12).map((x) => x.text);
  }

  rememberSaid(jid, text) {
    this.saidLog ||= [];
    this.saidLog.push({ jid, text: String(text).slice(0, 160) });
    if (this.saidLog.length > 120) this.saidLog.splice(0, this.saidLog.length - 120);
  }

  // ---------- envio ----------
  async send(jid, text) {
    if (!this.sock || this.status.state !== 'conectado') throw new Error('WhatsApp desconectado');
    // ritmo por número: intervalo mínimo entre mensagens enviadas (evita rajadas quando muitos leads falam juntos)
    const now = Date.now();
    const at = Math.max(now, this.nextSendAt || 0);
    this.nextSendAt = at + rand(900, 1600);
    if (at > now) await sleep(at - now);
    if (!this.sock || this.status.state !== 'conectado') throw new Error('WhatsApp desconectado');
    const sent = await this.sock.sendMessage(jid, { text });
    if (sent?.key?.id) this.botSentIds.add(sent.key.id);
    this.rememberSaid(jid, text);
    return sent;
  }

  async typeAndSend(jid, text, first = true) {
    // ritmo humano: um tempinho para "ler", depois "digitando" proporcional ao texto
    if (first) await sleep(rand(800, 2200));
    const typingMs = Math.min(9000, Math.max(first ? 1600 : 1100, text.length * rand(45, 65)));
    try {
      await this.sock.presenceSubscribe(jid);
      await this.sock.sendPresenceUpdate('composing', jid);
    } catch {}
    await sleep(typingMs);
    try { await this.sock.sendPresenceUpdate('paused', jid); } catch {}
    await this.send(jid, text);
  }

  async alertOwner(text) {
    const [tipo, titulo] = classifyAlert(text);
    notify(tipo, titulo, text.split('\n').slice(1).join('\n'), { agente: this.name }).catch((e) => this.log('⚠️  Push:', e.message));
    const n = this.cfg.ownerNumber;
    if (!n) return;
    try { await this.send(`${n}@s.whatsapp.net`, `[${this.name}] ${text}`); } catch (e) { this.log('⚠️  Falha ao alertar o dono:', e.message); }
  }

  /** Leitura de vendas acumulada da conversa (fase, interesse, ofertas, gostos). */
  salesState(chat) {
    return {
      fase: chat.fase || 'conexao', interesse: chat.interesse ?? null, msgsLead: chat.msgCount || 0,
      ofertas: chat.offers || 0, ultimaOfertaHa: chat.lastOfferMsg != null ? (chat.msgCount || 0) - chat.lastOfferMsg : null,
      gostos: (chat.gostos || []).join(', '),
      previasEnviadas: (chat.previews || []).length, previasLimite: this.cfg.previewLimit,
      msgsDesdePrevia: (() => { const h = chat.history || []; const i = h.map((m) => m.role === 'assistant' && m.content.includes('[enviei a prévia')).lastIndexOf(true); return i < 0 ? null : h.slice(i + 1).filter((m) => m.role === 'user').length; })(),
      previaRecente: Boolean(chat.lastPreviewId && Date.now() - (chat.lastPreviewAt || 0) < 30 * 60_000 && chat.previewResentFor !== chat.lastPreviewId),
      temMimo: loadPlans(this.dir).some((p) => p.tipo === 'mimo'),
      podePrevia: (chat.previews || []).length < this.cfg.previewLimit && previewsForPrompt(this.dir, chat.previews || []) !== '',
      chamadaPendente: chat.callPending || null,
      idadeConfirmada: chat.age === 'ok',
    };
  }

  /** Prévia para quando o lead pede: a padrão escolhida no painel; se já foi, a próxima não enviada. */
  previewFor(chat) {
    const sent = chat.previews || [];
    if (sent.length >= this.cfg.previewLimit) return null;
    const list = loadPreviews(this.dir);
    const def = this.cfg.previewDefault;
    if (def && !sent.includes(def) && list.some((p) => p.id === def)) return def;
    return list.find((p) => !sent.includes(p.id))?.id || null;
  }

  /** Envia uma prévia (foto/vídeo) para o lead, respeitando limite e envio único. */
  async sendPreview(jid, id, { force = false } = {}) {
    const chat = this.store.getChat(jid);
    const sent = chat.previews || [];
    if (chat.age === 'bloqueado') return false;
    if (chat.age !== 'ok') {
      // pergunta a idade e envia a prévia assim que ele confirmar
      this.store.updateChat(jid, { age: 'perguntado', pendingAgePreview: id }, false);
      await this.typeAndSend(jid, pickOne(AGE_ASK_PREVIEW), false);
      this.log(`🔞 Prévia aguardando ${this.label(chat, jid)} confirmar 18+`);
      return false;
    }
    if (!force && (sent.includes(id) || sent.length >= this.cfg.previewLimit)) return false;
    const p = previewFile(this.dir, id);
    if (!p) { this.log(`⚠️  IA pediu prévia inexistente: ${id}`); return false; }
    try {
      await this.sock.presenceSubscribe(jid);
      await this.sock.sendPresenceUpdate(p.tipo === 'video' ? 'recording' : 'composing', jid);
    } catch {}
    await sleep(rand(1500, 3000));
    // respeita o mesmo ritmo de envio por número
    const now = Date.now();
    const at = Math.max(now, this.nextSendAt || 0);
    this.nextSendAt = at + rand(900, 1600);
    if (at > now) await sleep(at - now);
    const mimetype = p.tipo === 'video' ? (p.mime === 'video/3gpp' ? 'video/3gpp' : 'video/mp4') : p.mime;
    // enviada como mídia normal: a visualização única enviada por aparelho conectado não aparece em muitos celulares
    const msg = { [p.tipo]: { url: p.path }, mimetype };
    const out = await this.sock.sendMessage(jid, msg);
    if (out?.key?.id) this.botSentIds.add(out.key.id);
    this.store.updateChat(jid, { previews: sent.includes(id) ? sent : [...sent, id], lastPreviewId: id, lastPreviewAt: Date.now() }, false);
    this.store.pushHistory(jid, 'assistant', `[enviei a prévia ${p.tipo === 'video' ? 'em vídeo' : 'em foto'}: ${p.legenda || id}]`, this.cfg.historyLimit);
    this.log(`🖼️  Prévia ${id} enviada para ${this.label(chat, jid)}`);
    return true;
  }

  /** Descobre qual item foi oferecido pelo nome ou pelo preço citado na mensagem. */
  planInText(text) {
    const t = String(text).toLowerCase();
    const plans = loadPlans(this.dir).filter((p) => p.tipo !== 'mimo');
    let best = null; let pos = -1;
    for (const p of plans) {
      const marks = [String(p.nome || '').toLowerCase(), brl(p.preco).toLowerCase(), String(p.preco).replace('.', ',')].filter((m) => m && m.length > 2);
      for (const m of marks) { const i = t.lastIndexOf(m); if (i > pos) { pos = i; best = p.id; } }
    }
    return best;
  }

  /** Opção escolhida pelo lead em poucas palavras: "o completo", "o de 15", "vip mensal", "o simples". */
  planChoice(text) {
    const norm = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const t = ` ${norm(text).replace(/[^a-z0-9,. ]/g, ' ')} `;
    const generic = new Set(['pack', 'vip', 'plano', 'acesso', 'de', 'do', 'da', 'o', 'a', 'chamada', 'video', 'min', 'minutos']);
    const hits = [];
    for (const p of loadPlans(this.dir).filter((x) => x.tipo !== 'mimo')) {
      const words = norm(p.nome || '').split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !generic.has(w));
      const price = Number(p.preco);
      const priceHit = price > 0 && new RegExp(`(r\\$\\s*|\\bde\\s+|\\bo\\s+)${Math.floor(price)}([,.]\\d{1,2})?([^0-9]|$)|(^|[^0-9])${Math.floor(price)}[,.]\\d{2}`).test(t);
      const wordHit = words.some((w) => t.includes(` ${w} `) || t.includes(` ${w}`));
      if (priceHit || wordHit) hits.push(p.id);
    }
    return hits.length === 1 ? hits[0] : null; // ambíguo: deixa a IA perguntar
  }

  updateSalesState(jid, r) {
    const chat = this.store.getChat(jid);
    const patch = {};
    if (r.fase) patch.fase = r.fase;
    if (r.interesse != null) patch.interesse = r.interesse;
    if (r.interesse >= 8 && !chat.hotNotified && chat.status !== 'comprou') {
      patch.hotNotified = true;
      const last = [...(chat.history || [])].reverse().find((m) => m.role === 'user')?.content || '';
      notify('quente', `🔥 Lead quente: ${chat.name || chat.phone || 'sem nome'}`, `Interesse ${r.interesse}/10. Última mensagem: "${last.slice(0, 120)}"`, { agente: this.name }).catch(() => {});
    }
    if (r.offered || r.checkout) { patch.offers = (chat.offers || 0) + 1; patch.lastOfferMsg = chat.msgCount || 0; patch.lastOfferAt = Date.now(); patch.followUps = 0; }
    if (r.offered && !r.checkout) {
      const planId = this.planInText((r.parts || []).join(' '));
      if (planId) patch.lastOfferPlan = planId;
    }
    if (r.gosto) {
      const g = (chat.gostos || []).filter((x) => x.toLowerCase() !== r.gosto.toLowerCase());
      patch.gostos = [...g, r.gosto].slice(-8);
    }
    if (Object.keys(patch).length) this.store.updateChat(jid, patch, false);
  }

  label(chat, jid) { return `${chat.name || 'Sem nome'} (${chat.phone || jid})`; }

  // ---------- idade ----------
  async ageGate(jid, chat, text) {
    if (chat.age === 'ok') return true;
    if (!this.cfg.ageGate && chat.age !== 'perguntado' && chat.age !== 'bloqueado') return true;
    if (chat.age === 'bloqueado') return false;
    if (chat.age === 'perguntado') {
      if (NO.test(text)) {
        this.store.updateChat(jid, { age: 'bloqueado', pausedUntil: Date.now() + FOREVER });
        this.store.logLead(jid, 'bloqueado_idade', text.slice(0, 200));
        this.log(`⛔ ${this.label(chat, jid)} não confirmou maioridade — bloqueado`);
        await this.typeAndSend(jid, this.cfg.ageGateDenyMessage);
        return false;
      }
      if (YES.test(text)) {
        this.store.updateChat(jid, { age: 'ok' });
        if (chat.pendingAgePreview) {
          const pid = chat.pendingAgePreview;
          this.store.updateChat(jid, { pendingAgePreview: null }, false);
          this.store.pushHistory(jid, 'user', '(confirmei que tenho 18 anos ou mais)', this.cfg.historyLimit);
          const intro = pickOne(PREVIEW_INTRO);
          await this.typeAndSend(jid, intro, false);
          this.store.pushHistory(jid, 'assistant', intro, this.cfg.historyLimit);
          await this.sendPreview(jid, pid);
          return false;
        }
        if (chat.pendingAgePlan) {
          const { id, price } = chat.pendingAgePlan;
          this.store.updateChat(jid, { pendingAgePlan: null }, false);
          this.store.pushHistory(jid, 'user', '(confirmei que tenho 18 anos ou mais)', this.cfg.historyLimit);
          await this.sendCheckout(jid, id, price);
          return false;
        }
        if (chat.firstMessage) this.enqueue(jid, chat.firstMessage);
        this.enqueue(jid, '(confirmei que tenho 18 anos ou mais)');
        return false;
      }
      await this.typeAndSend(jid, pickOne(AGE_ASK_AGAIN));
      return false;
    }
    this.store.updateChat(jid, { age: 'perguntado', firstMessage: text.slice(0, 500) });
    await this.typeAndSend(jid, this.cfg.ageGateMessage);
    return false;
  }

  // ---------- checkout e entrega ----------
  async sendCheckout(jid, planId, offered = null) {
    const chat = this.store.getChat(jid);
    const base = getPlan(this.dir, planId);
    if (!base) {
      await this.alertOwner(`⚠️ O bot tentou vender o plano "${planId}", que não existe. Confira os planos no painel.`);
      return;
    }
    // Sem idade confirmada, não gera cobrança: pergunta primeiro.
    if (chat.age !== 'ok') {
      this.store.updateChat(jid, { age: 'perguntado', pendingAgePlan: { id: base.id, price: offered || null } }, false);
      await this.typeAndSend(jid, pickOne(AGE_ASK_PIX), false);
      return;
    }
    // Preço negociado: nunca acima do preço cheio nem abaixo do mínimo (piso garantido pelo sistema).
    let plan = base;
    if (base.tipo === 'mimo') {
      const min = mimoMin(base);
      const v = Math.round(Number(offered) * 100) / 100;
      if (!(v > 0) || v < min) {
        this.store.updateChat(jid, { mimoPending: base.id, mimoAsks: 0 }, false);
        const msg = v > 0 ? pickOne([`ah amor, o mimo é a partir de ${brl(min)} 🥺 consegue esse?`, `aiin, o mínimo do mimo é ${brl(min)} 🥺 rola?`, `hmm, mimo é a partir de ${brl(min)}, tá? 😘 consegue?`]) : pickOne(['quanto você quer me dar de mimo, amor? 🥰', 'e quanto vc quer me mimar? 🙈', 'quanto vai ser o meu mimo? 😏']);
        await this.typeAndSend(jid, msg, false);
        this.store.pushHistory(jid, 'assistant', msg, this.cfg.historyLimit);
        return;
      }
      const val = Math.min(v, 5000);
      plan = { ...base, preco: val, precoOriginal: val };
      this.store.updateChat(jid, { mimoPending: null }, false);
      this.log(`🎁 Mimo de ${brl(val)} escolhido por ${this.label(chat, jid)}`);
    } else if (offered && this.cfg.negotiation && offered < Number(base.preco)) {
      const floor = minPrice(base, this.cfg.negotiationMin);
      const price = Math.max(floor, Math.round(offered * 100) / 100);
      plan = { ...base, preco: price, precoOriginal: base.preco };
      this.log(`🤝 Negociado: ${base.nome} de ${brl(base.preco)} por ${brl(price)}${price !== offered ? ` (oferta ${brl(offered)} abaixo do mínimo)` : ''}`);
    }
    const ref = newRef();
    try {
      let charge;
      try {
        charge = await createCharge(plan, { ref, phone: chat.phone, name: chat.name, document: chat.document });
      } catch (e) {
        // gateway exige CPF do comprador: pede ao lead e gera o Pix quando ele mandar
        if (/document|cpf/i.test(e.message) && !chat.document) {
          this.store.updateChat(jid, { pendingPlan: plan.id, pendingPrice: plan.precoOriginal ? plan.preco : null });
          await this.typeAndSend(jid, this.cfg.documentMessage.replaceAll('{plano}', plan.nome), false);
          this.store.pushHistory(jid, 'assistant', `[pedi o CPF para gerar o Pix do plano ${plan.nome}]`, this.cfg.historyLimit);
          this.log(`🪪 Pedindo CPF a ${this.label(chat, jid)} para gerar o Pix`);
          return;
        }
        throw e;
      }
      orders.create({ ref, agentId: this.id, agentName: this.name, jid, planId: plan.id, plano: plan.nome, valor: plan.preco, valorOriginal: plan.precoOriginal || plan.preco, phone: chat.phone, name: chat.name,
        link: charge.link || null, gatewayId: charge.gatewayId || null, webhookToken: charge.webhookToken || null });
      const fill = (t) => t.replaceAll('{plano}', plan.nome).replaceAll('{preco}', brl(plan.preco)).replaceAll('{link}', charge.link || '');
      if (charge.link) await this.typeAndSend(jid, fill(this.cfg.checkoutMessage), false);
      if (charge.pix) {
        if (!charge.link) await this.typeAndSend(jid, plan.tipo === 'mimo' ? `Ownn, obrigada amor 🥰 Aqui está o Pix do seu mimo (${brl(plan.preco)}). É só copiar o código abaixo e colar no app do seu banco. Assim que cair, te mando seu presentinho 🎁` : fill(this.cfg.pixMessage), false);
        if (charge.qrImage) {
          try {
            const sent = await this.sock.sendMessage(jid, { image: { url: charge.qrImage }, caption: 'QR Code do Pix' });
            if (sent?.key?.id) this.botSentIds.add(sent.key.id);
          } catch (e) { this.log('⚠️  Não consegui enviar a imagem do QR:', e.message); }
        }
        await this.send(jid, charge.pix);
      }
      this.store.pushHistory(jid, 'assistant', `[pagamento do plano ${plan.nome} enviado]`, this.cfg.historyLimit);
      this.log(`🧾 Cobrança ${ref}: ${plan.nome} ${brl(plan.preco)} → ${this.label(chat, jid)}`);
      notify('pix', `🧾 Pix gerado: ${plan.nome} ${brl(plan.preco)}`, `${this.label(chat, jid)} — aguardando pagamento`, { agente: this.name }).catch(() => {});
    } catch (e) {
      this.log('❌ Falha ao gerar cobrança:', e.message);
      await this.typeAndSend(jid, 'Ai, deu um probleminha pra gerar seu pagamento agora 😕 Já já te mando, tá?', false);
      await this.alertOwner(`⚠️ Falha ao gerar cobrança do plano ${plan.nome} para ${this.label(chat, jid)}: ${e.message}`);
    }
  }

  async deliver(order) {
    const plan = getPlan(this.dir, order.planId);
    const chat = this.store.getChat(order.jid);
    orders.update(order.ref, { status: 'pago', paidAt: Date.now() });
    this.store.updateChat(order.jid, { status: 'comprou' });
    this.store.logLead(order.jid, 'pago', `${order.plano} ${brl(order.valor)} (${order.ref})`);
    this.log(`💰 PAGO: ${order.plano} ${brl(order.valor)} — ${this.label(chat, order.jid)}`);
    const isCall = plan?.tipo === 'chamada';
    const isMimo = plan?.tipo === 'mimo';
    if (isCall) this.store.updateChat(order.jid, { callPending: `${plan.nome}${plan.duracao ? `, ${plan.duracao} min` : ''}` }, false);
    let entrega = plan?.entrega || (isMimo
      ? 'Recebi seu mimo! 🥰 Obrigada, amor… você é um fofo. Toma esse presentinho só pra você 🎁'
      : isCall
      ? 'Pagamento confirmado! 🎉 Que delícia, vou amar te ver 💛 Me diz o melhor dia e horário pra nossa chamada?'
      : 'Pagamento confirmado! 🎉 Em instantes te envio seu acesso.');
    // link de acesso ainda não cadastrado: confirma e avisa o dono para enviar manualmente
    const missingLink = !isCall && !isMimo && (/\[[^\]]*(LINK|COLE AQUI)[^\]]*\]/i.test(entrega) || /acesso:\s*$/i.test(entrega.trim()));
    if (missingLink) {
      entrega = 'Pagamento confirmado! 🎉 Obrigada, amor 💛 Já já te mando seu acesso aqui mesmo, tá?';
      await this.alertOwner(`⚠️ ENVIE O ACESSO MANUALMENTE: ${order.plano} foi pago por ${this.label(chat, order.jid)}, mas o item não tem link de acesso cadastrado.`);
    }
    try {
      await this.typeAndSend(order.jid, entrega, false);
      this.store.pushHistory(order.jid, 'assistant', entrega, this.cfg.historyLimit);
      orders.update(order.ref, { entregue: true });
      if (isMimo) {
        if (plan.previa && previewFile(this.dir, plan.previa)) await this.sendPreview(order.jid, plan.previa, { force: true });
        else if (!/https?:\/\//.test(plan.entrega || '')) await this.alertOwner(`🎁 ENVIE O MIMO MANUALMENTE para ${this.label(chat, order.jid)} (pagou ${brl(order.valor)}). Dica: escolha uma prévia de recompensa no item Mimo do painel para o bot enviar sozinho.`);
      }
    } catch (e) {
      this.log('❌ Falha ao entregar acesso:', e.message);
      orders.update(order.ref, { entregue: false, erroEntrega: e.message });
    }
    await this.alertOwner(isMimo
      ? `🎁 MIMO RECEBIDO! ${brl(order.valor)}\nCliente: ${this.label(chat, order.jid)}`
      : isCall
      ? `📹 CHAMADA VENDIDA! ${order.plano}${plan?.duracao ? ` (${plan.duracao} min)` : ''} — ${brl(order.valor)}\nCliente: ${this.label(chat, order.jid)}\nO bot vai perguntar o melhor horário e te avisar.`
      : `💰 VENDA! ${order.plano} — ${brl(order.valor)}\nCliente: ${this.label(chat, order.jid)}`);
  }

  // ---------- fluxo de resposta ----------
  enqueue(jid, text) {
    const buf = this.buffers.get(jid) || { texts: [], timer: null };
    buf.texts.push(text);
    clearTimeout(buf.timer);
    buf.timer = setTimeout(() => this.flush(jid), this.cfg.debounceMs);
    this.buffers.set(jid, buf);
  }

  async flush(jid, retry = 0) {
    if (this.busy.has(jid)) {
      const buf = this.buffers.get(jid);
      if (buf) { clearTimeout(buf.timer); buf.timer = setTimeout(() => this.flush(jid), 2000); }
      return;
    }
    const buf = this.buffers.get(jid);
    if (buf) { clearTimeout(buf.timer); this.buffers.delete(jid); }
    if (this.store.isPaused(jid)) return;
    if (buf?.texts.length) this.store.pushHistory(jid, 'user', buf.texts.join('\n'), this.cfg.historyLimit);
    const pending = () => this.store.getChat(jid).history.at(-1)?.role === 'user';
    if (!pending()) return; // nada novo para responder (ex.: tentativa repetida já atendida)

    this.busy.add(jid);
    try {
      const chat = this.store.getChat(jid);
      // Primeira mensagem do anúncio ("quero ver o conteúdo"): resposta pronta + prévia, sem gastar IA no pico.
      {
        const userMsgs = chat.history.filter((m) => m.role === 'user');
        const botMsgs = chat.history.filter((m) => m.role === 'assistant' && !m.content.startsWith('['));
        const first = userMsgs.map((m) => m.content).join(' ');
        // lead novo com "oi/olá": saudação + convite, sem IA
        if (!botMsgs.length && !AD_OPENER.test(first) && chat.age === 'ok' && first.replace(/\(confirmei[^)]*\)/g, '').trim().length <= 40 && !/\?/.test(first)) {
          const name = (chat.name || '').split(/\s+/)[0];
          const nm = name && /^[A-Za-zÀ-ú]{3,}$/.test(name) ? ` ${name[0].toUpperCase()}${name.slice(1).toLowerCase()}` : '';
          const g = pickOne(OPENER_GREET).replace('{n}', nm);
          const t = pickOne(OPENER_INVITE);
          await this.typeAndSend(jid, g, true);
          await this.typeAndSend(jid, t, false);
          this.store.pushHistory(jid, 'assistant', `${g}\n\n${t}`, this.cfg.historyLimit);
          this.store.updateChat(jid, { fase: 'desejo', teased: true }, false);
          this.log(`⚡ Resposta rápida (saudação) para ${this.label(chat, jid)}`);
          return;
        }
        // respondeu "sim" ao convite: manda a prévia, sem IA
        const lastU = chat.history.at(-1)?.role === 'user' ? chat.history.at(-1).content.trim() : '';
        if (chat.teased && botMsgs.length === 1 && YES_BUY.test(lastU) && chat.age === 'ok') {
          const pid = this.previewFor(chat);
          if (pid) {
            const intro = pickOne(PREVIEW_INTRO);
            await this.typeAndSend(jid, intro, true);
            this.store.pushHistory(jid, 'assistant', intro, this.cfg.historyLimit);
            this.store.updateChat(jid, { teased: false, interesse: Math.max(chat.interesse || 0, 7) }, false);
            try { await this.sendPreview(jid, pid); } catch (e) { this.log('⚠️  Falha ao enviar prévia:', e.message); }
            this.log(`⚡ Resposta rápida (convite aceito) para ${this.label(chat, jid)} + prévia`);
            return;
          }
        }
        if (!botMsgs.length && AD_OPENER.test(first) && chat.age === 'ok') {
          const pid = this.previewFor(chat);
          const name = (chat.name || '').split(/\s+/)[0];
          const nm = name && /^[A-Za-zÀ-ú]{3,}$/.test(name) ? ` ${name[0].toUpperCase()}${name.slice(1).toLowerCase()}` : '';
          const g = pickOne(OPENER_GREET).replace('{n}', nm);
          const t = pid ? pickOne(OPENER_TEASE) : pickOne(OPENER_NOPREV);
          await this.typeAndSend(jid, g, true);
          await this.typeAndSend(jid, t, false);
          this.store.pushHistory(jid, 'assistant', `${g}\n\n${t}`, this.cfg.historyLimit);
          this.store.updateChat(jid, { fase: 'desejo', interesse: Math.max(chat.interesse || 0, 7) }, false);
          if (pid) { try { await this.sendPreview(jid, pid); } catch (e) { this.log('⚠️  Falha ao enviar prévia:', e.message); } }
          this.log(`⚡ Resposta rápida (anúncio) para ${this.label(chat, jid)}${pid ? ' + prévia' : ''}`);
          return;
        }
      }
      // Ele disse "sim/pode/manda" logo depois da oferta: gera o Pix na hora, sem depender da IA.
      {
        const lastUser = chat.history.at(-1)?.role === 'user' ? chat.history.at(-1).content : '';
        const lastBot = [...chat.history].reverse().find((m) => m.role === 'assistant')?.content || '';
        const askedPix = /(pix|fecha|fechar|garant|libero|liberar|pegar|quer esse|vai querer|bora)/i.test(lastBot) && /\?|pix/i.test(lastBot);
        const saidYes = YES_BUY.test(lastUser.trim()) || PIX_PLEASE.test(lastUser);
        const wantsPreview = /(mostr|amostra|previa|prévia|foto sua|video seu|vídeo seu|tem foto|tem video|tem vídeo|deixa eu ver|quero ver)/i.test(lastUser) && !(chat.previews || []).length;
        const chosen = !wantsPreview && (chat.offers || 0) > 0 && lastUser.length < 60 ? this.planChoice(lastUser) : null;
        if (chosen && !/\b(n[aã]o|nao|depois|caro|amanh|quanto)/i.test(lastUser) && getPlan(this.dir, chosen)) {
          this.log(`💳 ${this.label(chat, jid)} escolheu ${chosen} — gerando o Pix`);
          await this.sendCheckout(jid, chosen, null);
          return;
        }
        const planId = chat.lastOfferPlan || this.planInText(lastBot);
        if (!wantsPreview && askedPix && saidYes && planId && !/\b(n[aã]o|nao|depois|caro|amanh)/i.test(lastUser) && getPlan(this.dir, planId)) {
          this.log(`💳 ${this.label(chat, jid)} aceitou a oferta — gerando o Pix (${planId})`);
          await this.sendCheckout(jid, planId, chat.lastOfferPrice || null);
          return;
        }
      }
      // Valor de mimo digitado pelo lead: gera o Pix na hora, sem passar pela IA.
      {
        const lastText = chat.history.at(-1)?.content || '';
        const mimos = loadPlans(this.dir).filter((p) => p.tipo === 'mimo');
        const talksMimo = mimos.length && /(mimo|presente|agrado|pix pra (voce|vc|você))/i.test(lastText);
        const mimoId = chat.mimoPending || (talksMimo ? mimos[0].id : null);
        const v = mimoId ? parseMoney(lastText) : null;
        if (mimoId && v) {
          await this.sendCheckout(jid, mimoId, v);
          return;
        }
        if (chat.mimoPending) {
          const asks = (chat.mimoAsks || 0) + 1;
          this.store.updateChat(jid, asks >= 3 ? { mimoPending: null, mimoAsks: 0 } : { mimoAsks: asks }, false);
        }
      }
      let r;
      // Se o lead mandar mais mensagens enquanto a IA pensa, junta e pensa de novo (no máximo 2x).
      for (let round = 0; round < 3; round++) {
        r = await generateReply(this.context(jid), this.store.getChat(jid).history, chat.name, this.salesState(this.store.getChat(jid)));
        const more = this.buffers.get(jid);
        if (!more || round === 2) break;
        clearTimeout(more.timer);
        this.buffers.delete(jid);
        this.store.pushHistory(jid, 'user', more.texts.join('\n'), this.cfg.historyLimit);
      }
      if (this.store.isPaused(jid)) return;
      const incoming = this.store.getChat(jid).history.at(-1)?.content || '';

      for (let i = 0; i < r.parts.length; i++) await this.typeAndSend(jid, r.parts[i], i === 0);
      if (r.parts.length) this.store.pushHistory(jid, 'assistant', r.parts.join('\n\n'), this.cfg.historyLimit);
      this.updateSalesState(jid, r);
      this.log(`🤖 [${r.provider}] ${r.fase ? `(${r.fase} ${r.interesse ?? '?'}/10${r.offered ? ', ofertou' : ''}) ` : ''}respondeu ${this.label(chat, jid)}${retry ? ` (tentativa ${retry + 1})` : ''}`);

      if (r.minor) {
        this.store.updateChat(jid, { age: 'bloqueado', pausedUntil: Date.now() + FOREVER, status: 'bloqueado' });
        this.store.logLead(jid, 'bloqueado_menor', incoming.slice(0, 200));
        this.log(`⛔ ${this.label(chat, jid)} indicou ser menor — bloqueado`);
        return;
      }
      if (r.ageOk && chat.age !== 'ok' && chat.age !== 'bloqueado') {
        this.store.updateChat(jid, { age: 'ok' }, false);
        this.log(`✅ ${this.label(chat, jid)} confirmou 18+ na conversa`);
      }
      if (r.signal === 'reenviar_previa') {
        const c = this.store.getChat(jid);
        if (c.lastPreviewId) { r.preview = c.lastPreviewId; r.forcePreview = true; this.store.updateChat(jid, { previewResentFor: c.lastPreviewId }, false); }
      }
      if (['pediu_previa', 'mostrar_previa'].includes(r.signal)) r.preview = this.previewFor(this.store.getChat(jid)) || r.preview;
      if (r.mimo && !r.checkout) {
        const mp = getPlan(this.dir, r.mimo) || loadPlans(this.dir).find((p) => p.tipo === 'mimo');
        if (mp) this.store.updateChat(jid, { mimoPending: mp.id, mimoAsks: 0 }, false);
      }
      if (r.preview) {
        try { await this.sendPreview(jid, r.preview, { force: Boolean(r.forcePreview) }); } catch (e) { this.log('⚠️  Falha ao enviar prévia:', e.message); }
      }
      if (r.agenda) {
        this.store.updateChat(jid, { callRequested: r.agenda }, false);
        this.log(`📅 ${this.label(chat, jid)} pediu a chamada para: ${r.agenda}`);
        await this.alertOwner(`📅 AGENDAR CHAMADA: ${this.label(chat, jid)}\nChamada: ${chat.callPending || 'vídeo'}\nHorário que ele pediu: ${r.agenda}\nResponda pra ele confirmando (o bot pausa quando você responde).`);
      }
      if (r.checkout) await this.sendCheckout(jid, r.checkout, r.checkoutPrice);

      if (r.status && r.status !== chat.status && chat.status !== 'comprou') {
        this.store.updateChat(jid, { status: r.status });
        this.store.logLead(jid, r.status, incoming.slice(0, 200));
        if (r.status === 'quente') await this.alertOwner(`🔥 Lead QUENTE: ${this.label(chat, jid)}\nÚltima msg: "${incoming.slice(0, 300)}"`);
      }
      if (r.human) {
        this.store.pause(jid, this.cfg.humanPauseMs);
        this.store.logLead(jid, 'pediu_humano', incoming.slice(0, 200));
        this.log(`🙋 ${this.label(chat, jid)} precisa de humano — bot pausado nesse chat`);
        await this.alertOwner(`🙋 ${this.label(chat, jid)} precisa de atendimento humano. O bot pausou nesse chat.\nPara reativar, mande *!bot* na conversa ou use o painel.`);
      }
    } catch (e) {
      // Nenhum lead fica sem resposta: tenta de novo mais tarde.
      if (retry < 4) {
        const delay = 30_000 * (retry + 1);
        this.log(`⏳ Não consegui responder ${jid} agora (${e.message.slice(0, 80)}). Tento de novo em ${delay / 1000}s.`);
        setTimeout(() => this.flush(jid, retry + 1), delay);
      } else {
        this.log('❌ Desisti de responder', jid, e.message);
        await this.alertOwner(`⚠️ Não consegui responder ${this.label(this.store.getChat(jid), jid)} depois de várias tentativas: ${e.message.slice(0, 200)}. Responda manualmente.`);
      }
    } finally {
      this.busy.delete(jid);
    }
  }

  /** Baixa o áudio do lead e transcreve; devolve o texto marcado com 🎤 (ou um aviso para a IA). */
  async hearAudio(msg, jid) {
    try {
      const inner = msg.message?.ephemeralMessage?.message || msg.message?.viewOnceMessage?.message || msg.message?.viewOnceMessageV2?.message || msg.message;
      const a = inner?.audioMessage;
      const buf = await downloadMediaMessage(msg, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: this.sock.updateMediaMessage });
      const t = await transcribeAudio(buf, a?.mimetype || 'audio/ogg');
      this.log(`🎤 Áudio de ${msg.pushName || jid} (${a?.seconds || '?'}s) transcrito: ${t.slice(0, 80).replace(/\d[\d.\-\/ ]{9,}\d/g, '[número oculto]') || '(sem fala)'}`);
      return /[a-zà-ú0-9]/i.test(t) ? `🎤 ${t}` : '[áudio sem fala que dê para entender]';
    } catch (e) {
      this.log(`⚠️  Não consegui ouvir o áudio de ${msg.pushName || jid}: ${e.message}`);
      return '[áudio que não consegui ouvir]';
    }
  }

  async handleOwnMessage(msg, jid, text) {
    if (this.botSentIds.has(msg.key.id)) return;
    const cmd = (text || '').trim().toLowerCase();
    if (cmd === '!bot' || cmd === '!pausar') {
      if (cmd === '!bot') { this.store.resume(jid); if (this.store.getChat(jid).history?.at(-1)?.role === 'user') setTimeout(() => this.flush(jid).catch(() => {}), 1500); } else this.store.pause(jid, FOREVER);
      this.log(cmd === '!bot' ? `▶️  Bot reativado em ${jid}` : `⏸️  Bot pausado em ${jid}`);
      try { await this.sock.sendMessage(jid, { delete: msg.key }); } catch {}
      return;
    }
    if (text) {
      this.store.pause(jid, this.cfg.humanPauseMs);
      this.buffers.delete(jid);
      this.store.pushHistory(jid, 'assistant', text, this.cfg.historyLimit);
      this.log(`👤 Você respondeu ${jid} — bot pausado por ${this.cfg.humanPauseMs / 3600000}h`);
    }
  }

  async onMessages({ messages, type }) {
    for (const msg of messages) {
      const jid = msg.key.remoteJid;
      if (ignoredJid(jid)) continue;
      const ts = Number(msg.messageTimestamp) || 0;
      let text = extractText(msg);
      const offline = ts < this.startTs - 30; // chegou enquanto o bot estava desligado/sem conexão

      if (msg.key.fromMe) { if (!offline) await this.handleOwnMessage(msg, jid, text); continue; }
      // mensagens recebidas com o bot fora do ar: responde as das últimas 12h (as mais antigas ficam sem resposta automática)
      if (ts < Date.now() / 1000 - CATCHUP_SECONDS) continue;
      if (!['notify', 'append'].includes(type) || !text) continue;
      if (AUTOMATED.test(text) && !this.store.allChats()[jid]?.history?.length) continue; // SMS de código etc.
      if (text === '[áudio]') text = await this.hearAudio(msg, jid);
      {
        // eco: ele colou/repetiu uma mensagem do próprio bot (ou é outro robô) — não vale como resposta
        const h0 = this.store.allChats()[jid]?.history || [];
        const norm = (t) => String(t).toLowerCase().replace(/\s+/g, ' ').trim();
        const tt = norm(text);
        if (tt.length > 25 && h0.slice(-6).some((m) => m.role === 'assistant' && norm(m.content).includes(tt))) {
          this.log(`🔁 ${msg.pushName || jid} repetiu uma mensagem do bot — ignorada`);
          continue;
        }
      }
      if (!this.cfg.active) continue;
      {
        const c0 = this.store.getChat(jid);
        const seen = c0.seenIds || [];
        if (msg.key.id && seen.includes(msg.key.id)) continue;
        if (offline && ts * 1000 <= (c0.lastInAt || (c0.history?.length ? c0.lastAt : 0) || 0)) continue; // já estava no histórico
        this.store.updateChat(jid, { seenIds: [...seen.slice(-40), msg.key.id].filter(Boolean), lastInAt: ts * 1000 }, false);
        if (offline) this.log(`📥 Mensagem recebida com o bot fora do ar (${new Date(ts * 1000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})`);
      }

      const phone = phoneOf(msg.key);
      if (this.cfg.ownerNumber && phone === this.cfg.ownerNumber) continue;

      const chat = this.store.getChat(jid);
      this.store.updateChat(jid, { name: msg.pushName || chat.name, phone: phone || chat.phone });
      if (this.cfg.onlyUnknown && this.savedContacts.has(jidNormalizedUser(jid))) continue;
      if (this.store.isPaused(jid) || !isWithinWorkHours(this.cfg)) {
        // não responde agora, mas guarda a mensagem: assim nada se perde quando a conversa for retomada
        this.store.pushHistory(jid, 'user', text, this.cfg.historyLimit);
        this.log(`📝 ${msg.pushName || jid}: mensagem guardada (${this.store.isPaused(jid) ? 'conversa pausada' : 'fora do horário'})`);
        continue;
      }

      this.log(`💬 ${msg.pushName || jid}: ${text.slice(0, 80).replace(/\d[\d.\-\/ ]{9,}\d/g, "[número oculto]")}`);
      try { await this.sock.readMessages([msg.key]); } catch {}
      if (chat.followUps) this.store.updateChat(jid, { followUps: 0 }, false);
      if (chat.status === 'novo') {
        this.store.updateChat(jid, { status: 'frio' });
        this.store.logLead(jid, 'novo', text.slice(0, 200));
      }
      // aguardando CPF para gerar o Pix?
      const cur = this.store.getChat(jid);
      if (cur.pendingPlan) {
        const doc = validDocument(text);
        if (doc) {
          const planId = cur.pendingPlan;
          const price = cur.pendingPrice || null;
          this.store.updateChat(jid, { document: doc, pendingPlan: null, pendingPrice: null });
          this.store.pushHistory(jid, 'user', '[cliente enviou o CPF]', this.cfg.historyLimit);
          await this.sendCheckout(jid, planId, price);
          continue;
        }
        if (looksLikeDocument(text)) {
          await this.typeAndSend(jid, 'Hmm, esse CPF não parece válido 🤔 Confere e me manda de novo, só os números?');
          continue;
        }
      }
      try {
        {
          const c = this.store.getChat(jid);
          if (c.age !== 'ok' && c.age !== 'bloqueado' && text) {
            if (STATED_MINOR.test(text) && !STATED_ADULT.test(text)) {
              this.store.updateChat(jid, { age: 'bloqueado', pausedUntil: Date.now() + FOREVER, status: 'bloqueado' });
              this.store.logLead(jid, 'bloqueado_menor', text.slice(0, 200));
              this.log(`⛔ ${this.label(c, jid)} disse ser menor — bloqueado`);
              await this.typeAndSend(jid, this.cfg.ageGateDenyMessage);
              continue;
            }
            if (STATED_ADULT.test(text) && c.age !== 'perguntado') {
              this.store.updateChat(jid, { age: 'ok' }, false);
              this.log(`✅ ${this.label(c, jid)} disse a idade (18+) na conversa`);
            }
          }
        }
        if (!(await this.ageGate(jid, this.store.getChat(jid), text))) continue;
      } catch (e) { this.log('❌ Erro na verificação de idade:', e.message); continue; }
      this.enqueue(jid, text);
    }
  }

  /**
   * Recapitulação: o WhatsApp manda o histórico recente das conversas quando o aparelho é conectado
   * (QR Code). Aqui o bot procura conversas em que a última mensagem é do lead (até 12h) e que ninguém
   * respondeu — nem o bot, nem você pelo celular — e responde agora.
   */
  async onHistory({ messages = [], syncType }) {
    if (!this.cfg.active || !messages.length) return;
    const limit = Date.now() / 1000 - CATCHUP_SECONDS;
    const byChat = new Map();
    for (const m of messages) {
      const jid = m.key?.remoteJid;
      if (ignoredJid(jid)) continue;
      if ((Number(m.messageTimestamp) || 0) < limit) continue;
      if (!byChat.has(jid)) byChat.set(jid, []);
      byChat.get(jid).push(m);
    }
    const all = this.store.allChats() || {};
    let n = 0;
    for (const [jid0, msgs] of byChat) {
      msgs.sort((a, b) => Number(a.messageTimestamp) - Number(b.messageTimestamp));
      const last = msgs.at(-1);
      if (last.key.fromMe) continue; // a última palavra já foi sua ou do bot
      const alt = msgs.map((m) => m.key.remoteJidAlt).find(Boolean);
      const jid = all[jid0] ? jid0 : (alt && all[alt] ? alt : jid0);
      const phone = phoneOf(last.key);
      if (this.cfg.ownerNumber && phone === this.cfg.ownerNumber) continue;
      if (this.cfg.onlyUnknown && this.savedContacts.has(jidNormalizedUser(jid))) continue;
      const chat = this.store.getChat(jid);
      if (this.store.isPaused(jid) || chat.status === 'bloqueado' || this.busy.has(jid) || this.buffers.has(jid)) continue;
      const pend = [];
      for (let i = msgs.length - 1; i >= 0 && !msgs[i].key.fromMe; i--) pend.unshift(msgs[i]);
      // o que já está salvo no histórico não entra de novo
      const h = chat.history || [];
      const lastStored = h.at(-1);
      const lastAt = lastStored?.at || 0;
      const storedUser = lastStored?.role === 'user' ? lastStored.content : '';
      const seen = chat.seenIds || [];
      const novos = pend.filter((m) => {
        const t = extractText(m);
        if (!t) return false;
        if (storedUser.includes(t)) return false;
        return Number(m.messageTimestamp) * 1000 > lastAt || !h.length || lastStored?.role === 'user';
      });
      const texts = novos.map(extractText).filter(Boolean);
      if (!texts.length) {
        // nada novo, mas a última mensagem salva é do lead e ninguém respondeu: responde também
        if (lastStored?.role === 'user') { setTimeout(() => this.flush(jid).catch((e) => this.log('❌', e.message)), 3000 + n * 4000); n += 1; }
        continue;
      }
      this.store.updateChat(jid, {
        name: last.pushName || chat.name, phone: phone || chat.phone,
        seenIds: [...seen, ...novos.map((m) => m.key.id)].filter(Boolean).slice(-40),
        lastInAt: Number(last.messageTimestamp) * 1000,
      }, false);
      if (chat.status === 'novo') { this.store.updateChat(jid, { status: 'frio' }); this.store.logLead(jid, 'novo', texts.join(' ').slice(0, 200)); }
      this.store.pushHistory(jid, 'user', texts.join('\n'), this.cfg.historyLimit);
      setTimeout(() => this.flush(jid).catch((e) => this.log('❌', e.message)), 3000 + n * 4000);
      n += 1;
    }
    if (n) {
      this.log(`📥 Recapitulação: ${n} conversa(s) com mensagens sem resposta — respondendo agora`);
      notify('sistema', `📥 ${this.name}: recapitulação`, `${n} conversa(s) que ficaram sem resposta estão sendo respondidas agora.`, { agente: this.name }).catch(() => {});
    }
  }

  /**
   * Retomada: lead que sumiu depois da prévia, da oferta ou do Pix recebe até 2 mensagens
   * (25 min e ~5h depois), escritas pela IA no jeito daquele lead. Nunca insiste além disso.
   */
  async followUpTick() {
    if (!this.cfg.active || this.status.state !== 'conectado' || !isWithinWorkHours(this.cfg)) return;
    const now = Date.now();
    const pend = orders.list().filter((o) => o.agentId === this.id && o.status !== 'pago' && now - (o.createdAt || 0) < 20 * 3600e3);
    let sent = 0;
    for (const [jid, c] of Object.entries(this.store.allChats() || {})) {
      if (sent >= 3) break; // poucas por rodada, para não parecer disparo em massa
      const last = c.history?.at(-1);
      if (!last || last.role !== 'assistant') continue;
      if (['comprou', 'bloqueado'].includes(c.status) || c.age === 'bloqueado' || this.store.isPaused(jid)) continue;
      if (this.busy.has(jid) || this.buffers.has(jid)) continue;
      const pix = pend.find((o) => o.jid === jid);
      const engaged = pix || (c.offers || 0) > 0 || (c.previews || []).length > 0 || ['desejo', 'oferta', 'fechamento'].includes(c.fase);
      if (!engaged) continue;
      const n = c.followUps || 0;
      const quiet = now - (last.at || c.lastAt || now);
      if (n >= 2 || quiet > 20 * 3600e3) continue;
      if (n === 0 && quiet < (pix ? 10 : 25) * 60_000) continue;
      if (n === 1 && quiet < 5 * 3600e3) continue;
      this.store.updateChat(jid, { followUps: n + 1 }, false);
      try {
        const st = { ...this.salesState(c), followUp: n + 1, pixPendente: pix ? `${pix.plano} ${brl(pix.valor)}` : null };
        const hist = [...c.history, { role: 'user', content: '(ele não respondeu sua última mensagem)' }];
        const r = await generateReply(this.context(jid), hist, c.name, st);
        const parts = (r.parts || []).slice(0, 2);
        if (!parts.length) continue;
        for (let i = 0; i < parts.length; i++) await this.typeAndSend(jid, parts[i], i === 0);
        this.store.pushHistory(jid, 'assistant', parts.join('\n\n'), this.cfg.historyLimit);
        if (r.mimo) { const mp = loadPlans(this.dir).find((p) => p.tipo === 'mimo'); if (mp) this.store.updateChat(jid, { mimoPending: mp.id, mimoAsks: 0 }, false); }
        if (r.offered) this.updateSalesState(jid, r);
        this.log(`🔁 Retomada ${n + 1}/2 com ${this.label(c, jid)}${pix ? ' (Pix pendente)' : ''}`);
        sent += 1;
      } catch (e) { this.log('⚠️  Retomada falhou:', e.message); }
    }
  }

  /** Ao conectar: responde conversas que ficaram com a última mensagem do lead sem resposta (até 12h). */
  catchUp() {
    if (!this.cfg.active || this.status.state !== 'conectado' || !isWithinWorkHours(this.cfg)) return;
    const limit = Date.now() - CATCHUP_SECONDS * 1000;
    const pend = Object.entries(this.store.allChats() || {}).filter(([jid, c]) =>
      c?.history?.at(-1)?.role === 'user' && (c.lastAt || 0) > limit && !this.store.isPaused(jid)
      && !this.busy.has(jid) && !this.buffers.has(jid) && c.status !== 'bloqueado');
    if (!pend.length) return;
    this.log(`📥 ${pend.length} conversa(s) sem resposta: respondendo agora`);
    pend.forEach(([jid], i) => setTimeout(() => this.flush(jid).catch((e) => this.log('❌', e.message)), i * 4000));
  }

  // ---------- aprendizado ----------
  async learnNow(opts) {
    if (this.learning) return { analyzed: 0, busy: true };
    this.learning = true;
    try { return await learningCycle(this, opts); } finally { this.learning = false; }
  }

  // ---------- conexão ----------
  async start() {
    this.stopped = false;
    this.startTs = Math.floor(Date.now() / 1000);
    await this.connect();
    clearInterval(this.learnTimer);
    clearInterval(this.catchUpTimer);
    clearInterval(this.followTimer);
    this.learnTimer = setInterval(() => { if (this.cfg.learning) this.learnNow().catch(() => {}); }, LEARN_EVERY_MS);
  }

  async connect() {
    if (this.stopped) return;
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));
    this.status.state = 'conectando';
    const sock = makeWASocket({ version, auth: state, logger, browser: Browsers.macOS('Desktop'), markOnlineOnConnect: false, syncFullHistory: false });
    this.sock = sock;

    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (sock !== this.sock) return;
      if (qr) {
        this.status.state = 'qr';
        this.status.qr = await QRCode.toDataURL(qr, { margin: 1, width: 320 }).catch(() => null);
        this.log(`📱 Aguardando QR Code — escaneie pelo painel (http://localhost:${this.cfg.port})`);
      }
      if (connection === 'open') {
        this.retryDelay = 0;
        if (this.downAlerted) { this.downAlerted = false; notify('sistema', `✅ ${this.name}: WhatsApp reconectado`, 'O bot voltou a responder.', { agente: this.name }).catch(() => {}); }
        clearTimeout(this.downTimer);
        Object.assign(this.status, { state: 'conectado', qr: null, me: sock.user?.id?.split(':')[0] || null, since: Date.now() });
        this.log(`✅ Conectado (${this.status.me})`);
        setTimeout(() => this.catchUp(), 8000);
        clearInterval(this.catchUpTimer);
        this.catchUpTimer = setInterval(() => this.catchUp(), 5 * 60_000); // pega o que ficou para trás (ex.: fim do horário, conversa retomada)
        clearInterval(this.followTimer);
        this.followTimer = setInterval(() => this.followUpTick().catch((e) => this.log('❌ Retomada:', e.message)), 2 * 60_000);
      }
      if (connection === 'close') {
        const code = lastDisconnect?.error?.output?.statusCode;
        this.status.state = this.stopped ? 'parado' : 'desconectado';
        if (this.stopped) return;
        if (code === DisconnectReason.loggedOut) {
          this.log('🚪 Sessão desconectada no celular. Gerando novo QR...');
          notify('sistema', `🚪 ${this.name}: WhatsApp desconectado`, 'A sessão foi encerrada no celular. Abra o painel no Mac e escaneie o QR Code de novo.', { agente: this.name }).catch(() => {});
          fs.rmSync(this.authDir, { recursive: true, force: true });
        } else {
          this.log(`🔌 Conexão caiu (código ${code}). Reconectando...`);
          clearTimeout(this.downTimer);
          this.downTimer = setTimeout(() => {
            if (this.status.state !== 'conectado' && !this.stopped) { this.downAlerted = true; notify('sistema', `🔌 ${this.name}: WhatsApp fora do ar`, 'O bot está sem conexão há 5 minutos e tentando reconectar. Confira a internet do Mac.', { agente: this.name }).catch(() => {}); }
          }, 5 * 60_000);
        }
        if (code === 403) {
          // WhatsApp recusou o número (restrição/banimento): não insiste, para não piorar
          this.status.state = 'bloqueado';
          this.log('⛔ O WhatsApp recusou este número (código 403: restrição ou banimento). O bot parou de tentar. Abra o WhatsApp no celular para ver o aviso.');
          notify('sistema', `⛔ ${this.name}: número recusado pelo WhatsApp`, 'O WhatsApp recusou a conexão (403). Pode ser restrição ou banimento do número. O bot parou de tentar; abra o WhatsApp no celular para ver o aviso.', { agente: this.name }).catch(() => {});
          return;
        }
        // espera crescente entre tentativas (3s, 6s, 12s… até 2 min) para não martelar o WhatsApp
        this.retryDelay = code === DisconnectReason.loggedOut ? 3000 : Math.min((this.retryDelay || 1500) * 2, 120_000);
        setTimeout(() => this.connect().catch((e) => this.log('❌', e.message)), this.retryDelay);
      }
    });
    const addContacts = (list) => list.forEach((c) => c.name && this.savedContacts.add(jidNormalizedUser(c.id)));
    sock.ev.on('contacts.upsert', addContacts);
    sock.ev.on('contacts.update', addContacts);
    sock.ev.on('messages.upsert', (ev) => this.onMessages(ev).catch((e) => this.log('❌', e.message)));
    sock.ev.on('messaging-history.set', (ev) => this.onHistory(ev).catch((e) => this.log('❌ Recapitulação:', e.message)));
  }

  async stop({ logout = false } = {}) {
    this.stopped = true;
    clearInterval(this.learnTimer);
    try {
      if (logout) await this.sock?.logout();
      else this.sock?.end(undefined);
    } catch {}
    this.sock = null;
    this.status = { state: 'parado', qr: null, me: null, since: Date.now() };
    this.store.flush();
  }

  publicStatus() {
    return { id: this.id, name: this.name, ...this.status, active: this.cfg.active, learning: this.cfg.learning };
  }
}
