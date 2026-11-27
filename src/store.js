// Persistência simples em JSON/CSV (sem banco de dados).
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve('data');
const STATE_FILE = path.join(DATA_DIR, 'conversas.json');
const LEADS_FILE = path.join(DATA_DIR, 'leads.csv');

fs.mkdirSync(DATA_DIR, { recursive: true });

let state = { chats: {}, orders: {} };
try {
  state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
} catch { /* primeiro uso */ }
state.chats ||= {};
state.orders ||= {};

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, STATE_FILE);
  }, 500);
}

export function getChat(jid) {
  if (!state.chats[jid]) {
    state.chats[jid] = { history: [], pausedUntil: 0, status: 'novo', name: '', phone: '', age: 'pendente', createdAt: Date.now(), lastAt: Date.now() };
  }
  return state.chats[jid];
}

export function updateChat(jid, patch) {
  Object.assign(getChat(jid), patch, { lastAt: Date.now() });
  save();
}

export function pushHistory(jid, role, content, limit) {
  const chat = getChat(jid);
  const last = chat.history[chat.history.length - 1];
  // A API exige alternância user/assistant: junta mensagens seguidas do mesmo papel.
  if (last && last.role === role) last.content += '\n' + content;
  else chat.history.push({ role, content, at: Date.now() });
  if (chat.history.length > limit) chat.history = chat.history.slice(-limit);
  while (chat.history.length && chat.history[0].role !== 'user') chat.history.shift();
  save();
}

export function isPaused(jid) {
  return getChat(jid).pausedUntil > Date.now();
}

export function pause(jid, ms) {
  updateChat(jid, { pausedUntil: Date.now() + ms });
}

export function resume(jid) {
  updateChat(jid, { pausedUntil: 0 });
}

const csv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export function logLead(jid, status, note = '') {
  const chat = getChat(jid);
  if (!fs.existsSync(LEADS_FILE)) {
    fs.writeFileSync(LEADS_FILE, '﻿data,telefone,nome,status,observacao\n');
  }
  const line = [new Date().toLocaleString('pt-BR'), chat.phone || jid, chat.name, status, note].map(csv).join(',');
  fs.appendFileSync(LEADS_FILE, line + '\n');
}

// ---------- pedidos ----------
export function createOrder(order) {
  state.orders[order.ref] = { status: 'pendente', createdAt: Date.now(), ...order };
  save();
  return state.orders[order.ref];
}

export function findOrder({ ref, gatewayId }) {
  if (ref && state.orders[ref]) return state.orders[ref];
  if (gatewayId) return Object.values(state.orders).find((o) => o.gatewayId && String(o.gatewayId) === String(gatewayId));
  return null;
}

export function updateOrder(ref, patch) {
  if (!state.orders[ref]) return null;
  Object.assign(state.orders[ref], patch);
  save();
  return state.orders[ref];
}

export function listOrders() {
  return Object.values(state.orders).sort((a, b) => b.createdAt - a.createdAt);
}

export function listChats() {
  return Object.entries(state.chats)
    .map(([jid, c]) => ({ jid, name: c.name, phone: c.phone, status: c.status, age: c.age, paused: c.pausedUntil > Date.now(),
      lastAt: c.lastAt || c.createdAt, last: c.history[c.history.length - 1]?.content?.slice(0, 120) || '' }))
    .sort((a, b) => b.lastAt - a.lastAt);
}

export function getHistory(jid) {
  return state.chats[jid]?.history || [];
}
