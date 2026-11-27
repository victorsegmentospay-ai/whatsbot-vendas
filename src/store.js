// Persistência simples em JSON/CSV (sem banco de dados).
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve('data');
const STATE_FILE = path.join(DATA_DIR, 'conversas.json');
const LEADS_FILE = path.join(DATA_DIR, 'leads.csv');

fs.mkdirSync(DATA_DIR, { recursive: true });

let state = { chats: {} };
try {
  state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
} catch { /* primeiro uso */ }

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
    state.chats[jid] = { history: [], pausedUntil: 0, status: 'novo', name: '', phone: '', createdAt: Date.now() };
  }
  return state.chats[jid];
}

export function updateChat(jid, patch) {
  Object.assign(getChat(jid), patch);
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
