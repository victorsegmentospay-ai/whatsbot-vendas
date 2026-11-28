// Persistência simples em JSON/CSV (sem banco de dados).
//  - createStore(dir): conversas e leads de UM agente.
//  - orders: pedidos de TODOS os agentes (data/pedidos.json), para o webhook achar qualquer pedido.
import fs from 'node:fs';
import path from 'node:path';

function jsonFile(file, initial) {
  let data = initial;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* novo */ }
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fs.renameSync(tmp, file);
    }, 400);
  };
  return { get data() { return data; }, save };
}

const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export function createStore(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const f = jsonFile(path.join(dir, 'conversas.json'), { chats: {} });
  f.data.chats ||= {};
  const LEADS_FILE = path.join(dir, 'leads.csv');

  const getChat = (jid) => {
    if (!f.data.chats[jid]) {
      f.data.chats[jid] = { history: [], pausedUntil: 0, status: 'novo', name: '', phone: '', age: 'pendente', createdAt: Date.now(), lastAt: Date.now() };
    }
    return f.data.chats[jid];
  };

  return {
    getChat,
    allChats: () => f.data.chats,
    updateChat(jid, patch, touch = true) {
      Object.assign(getChat(jid), patch, touch ? { lastAt: Date.now() } : {});
      f.save();
    },
    pushHistory(jid, role, content, limit) {
      const chat = getChat(jid);
      const last = chat.history[chat.history.length - 1];
      if (last && last.role === role) last.content += '\n' + content;
      else chat.history.push({ role, content, at: Date.now() });
      if (chat.history.length > limit) chat.history = chat.history.slice(-limit);
      while (chat.history.length && chat.history[0].role !== 'user') chat.history.shift();
      chat.msgCount = (chat.msgCount || 0) + (role === 'user' ? 1 : 0);
      chat.lastAt = Date.now();
      f.save();
    },
    isPaused: (jid) => getChat(jid).pausedUntil > Date.now(),
    pause(jid, ms) { getChat(jid).pausedUntil = Date.now() + ms; f.save(); },
    resume(jid) { getChat(jid).pausedUntil = 0; f.save(); },
    logLead(jid, status, note = '') {
      const chat = getChat(jid);
      if (!fs.existsSync(LEADS_FILE)) fs.writeFileSync(LEADS_FILE, '﻿data,telefone,nome,status,observacao\n');
      fs.appendFileSync(LEADS_FILE, [new Date().toLocaleString('pt-BR'), chat.phone || jid, chat.name, status, note].map(csv).join(',') + '\n');
    },
    listChats() {
      return Object.entries(f.data.chats)
        .map(([jid, c]) => ({ jid, name: c.name, phone: c.phone, status: c.status, age: c.age, paused: c.pausedUntil > Date.now(),
          lastAt: c.lastAt || c.createdAt, learned: Boolean(c.learnedAt), fase: c.fase || null, interesse: c.interesse ?? null, offers: c.offers || 0, gostos: c.gostos || [], last: c.history[c.history.length - 1]?.content?.slice(0, 120) || '' }))
        .sort((a, b) => b.lastAt - a.lastAt);
    },
    getHistory: (jid) => f.data.chats[jid]?.history || [],
    flush: () => f.save(),
  };
}

// ---------- pedidos (globais) ----------
const ordersFile = jsonFile(path.resolve('data', 'pedidos.json'), { orders: {} });
ordersFile.data.orders ||= {};
const O = () => ordersFile.data.orders;

export const orders = {
  create(order) {
    O()[order.ref] = { status: 'pendente', createdAt: Date.now(), ...order };
    ordersFile.save();
    return O()[order.ref];
  },
  find({ ref, gatewayId }) {
    if (ref && O()[ref]) return O()[ref];
    if (gatewayId) return Object.values(O()).find((o) => o.gatewayId && String(o.gatewayId) === String(gatewayId)) || null;
    return null;
  },
  update(ref, patch) {
    if (!O()[ref]) return null;
    Object.assign(O()[ref], patch);
    ordersFile.save();
    return O()[ref];
  },
  list: () => Object.values(O()).sort((a, b) => b.createdAt - a.createdAt),
  importLegacy(list) {
    for (const o of list) if (o?.ref && !O()[o.ref]) O()[o.ref] = o;
    ordersFile.save();
  },
};
