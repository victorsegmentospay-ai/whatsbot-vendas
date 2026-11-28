// Painel de administração + API + webhook do gateway.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, setting, loadSettings, saveSettings, SETTINGS_FIELDS, SECRET_FIELDS } from './config.js';
import { loadPlans } from './plans.js';
import { parseWebhook } from './payments.js';
import { generateReply } from './ai.js';
import * as store from './store.js';

const KNOWLEDGE_DIR = path.resolve('knowledge');
const ADMIN_HTML = path.resolve('public', 'admin.html');
const MAX_BODY = 1024 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Corpo muito grande')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try { return JSON.parse(raw); } catch {
    // alguns gateways mandam form-urlencoded
    return Object.fromEntries(new URLSearchParams(raw));
  }
}

const send = (res, code, data, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(type.startsWith('application/json') ? JSON.stringify(data) : data);
};

function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function authorized(req) {
  const pass = config.adminPassword;
  if (!pass) return true;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const [, pwd] = Buffer.from(h.slice(6), 'base64').toString().split(/:(.*)/s);
  return safeEqual(pwd ?? '', pass);
}

function publicSettings() {
  const s = loadSettings();
  const out = {};
  const secretsSet = {};
  for (const k of SETTINGS_FIELDS) {
    if (SECRET_FIELDS.includes(k)) { secretsSet[k] = Boolean(setting(k)); out[k] = ''; }
    else out[k] = s[k] ?? process.env[k] ?? '';
  }
  return { values: out, secretsSet };
}

function validatePlans(plans) {
  if (!Array.isArray(plans)) throw new Error('A lista de planos precisa ser um array');
  const ids = new Set();
  return plans.map((p, i) => {
    const id = String(p.id || '').trim().toLowerCase().replace(/[^\w-]/g, '');
    if (!id) throw new Error(`Plano ${i + 1}: falta o identificador`);
    if (ids.has(id)) throw new Error(`Identificador repetido: ${id}`);
    ids.add(id);
    const preco = Number(String(p.preco).replace(',', '.'));
    if (!p.nome || !(preco > 0)) throw new Error(`Plano "${id}": nome e preço são obrigatórios`);
    return { id, nome: String(p.nome), preco, descricao: String(p.descricao || ''), checkoutUrl: String(p.checkoutUrl || ''), entrega: String(p.entrega || '') };
  });
}

/**
 * @param {{ getStatus: () => object, onPaid: (order) => Promise<void>, pauseChat: (jid)=>void, resumeChat: (jid)=>void }} deps
 */
export function startServer(deps) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = `${req.method} ${url.pathname}`;
    try {
      // ---- webhook do gateway (sem senha do painel; protegido por segredo) ----
      if (url.pathname === '/webhook/pagamento' && req.method === 'POST') {
        const secret = setting('WEBHOOK_SECRET');
        if (!secret || !safeEqual(url.searchParams.get('secret') || '', secret)) return send(res, 401, { ok: false });
        const payload = await readJson(req);
        const info = parseWebhook(payload);
        const order = store.findOrder(info);
        if (order?.webhookToken && info.token !== order.webhookToken) {
          console.log(`⚠️  Webhook com token inválido para o pedido ${order.ref} — ignorado`);
          return send(res, 401, { ok: false });
        }
        console.log(`💳 Webhook: ref=${info.ref} id=${info.gatewayId} status=${info.status} → ${order ? order.ref : 'pedido não encontrado'}`);
        if (order && info.paid && order.status !== 'pago') await deps.onPaid(order);
        else if (order && !info.paid) store.updateOrder(order.ref, { gatewayStatus: info.status });
        return send(res, 200, { ok: true });
      }
      if (route === 'GET /health') return send(res, 200, { ok: true });

      // ---- daqui pra baixo: painel ----
      // Acesso vindo pelo túnel público: só com senha do painel definida.
      const viaTunnel = Boolean(req.headers['cf-ray'] || req.headers['cf-connecting-ip']);
      if (viaTunnel && !config.adminPassword) return send(res, 403, { error: 'Painel disponível só no computador do bot' });
      if (!authorized(req)) {
        res.writeHead(401, { 'www-authenticate': 'Basic realm="Painel do bot"' });
        return res.end('Senha necessária');
      }

      if (route === 'GET /' || route === 'GET /admin') return send(res, 200, fs.readFileSync(ADMIN_HTML, 'utf8'), 'text/html; charset=utf-8');

      if (route === 'GET /api/state') {
        return send(res, 200, {
          whatsapp: deps.getStatus(),
          settings: publicSettings(),
          oferta: fs.readFileSync(path.join(KNOWLEDGE_DIR, config.knowledgeFile), 'utf8'),
          planos: loadPlans(),
          chats: store.listChats().slice(0, 300),
          orders: store.listOrders().slice(0, 300),
        });
      }
      if (route === 'GET /api/whatsapp') return send(res, 200, deps.getStatus());

      if (route === 'POST /api/settings') {
        const body = await readJson(req);
        const patch = {};
        for (const k of SETTINGS_FIELDS) {
          if (!(k in body)) continue;
          if (SECRET_FIELDS.includes(k) && !body[k]) continue; // vazio = manter a atual
          patch[k] = body[k];
        }
        saveSettings(patch);
        return send(res, 200, { ok: true });
      }
      if (route === 'POST /api/oferta') {
        const { texto } = await readJson(req);
        if (typeof texto !== 'string') throw new Error('Texto inválido');
        fs.writeFileSync(path.join(KNOWLEDGE_DIR, config.knowledgeFile), texto);
        return send(res, 200, { ok: true });
      }
      if (route === 'POST /api/planos') {
        const { planos } = await readJson(req);
        const clean = validatePlans(planos);
        fs.writeFileSync(path.join(KNOWLEDGE_DIR, 'planos.json'), JSON.stringify(clean, null, 2));
        return send(res, 200, { ok: true, planos: clean });
      }
      if (route === 'GET /api/chat') return send(res, 200, { history: store.getHistory(url.searchParams.get('jid')) });
      if (route === 'POST /api/chat/pause') { const { jid } = await readJson(req); deps.pauseChat(jid); return send(res, 200, { ok: true }); }
      if (route === 'POST /api/chat/resume') { const { jid } = await readJson(req); deps.resumeChat(jid); return send(res, 200, { ok: true }); }

      if (route === 'POST /api/orders/mark-paid') {
        const { ref } = await readJson(req);
        const order = store.findOrder({ ref });
        if (!order) throw new Error('Pedido não encontrado');
        if (order.status !== 'pago') await deps.onPaid(order);
        return send(res, 200, { ok: true });
      }

      if (route === 'POST /api/simular') {
        const { history } = await readJson(req);
        if (!Array.isArray(history) || !history.length) throw new Error('Histórico vazio');
        const r = await generateReply(history.slice(-40), 'Cliente Teste');
        return send(res, 200, r);
      }

      return send(res, 404, { error: 'Não encontrado' });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  });

  const host = setting('HOST', '127.0.0.1');
  server.listen(config.port, host, () => {
    console.log(`🖥️  Painel: http://localhost:${config.port}${config.adminPassword ? '' : '  (sem senha: defina ADMIN_PASSWORD no .env)'}`);
  });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`⚠️  A porta ${config.port} já está em uso: provavelmente o bot já está aberto em outra janela. Encerrando esta cópia.`);
      process.exit(3);
    }
    console.error('❌ Painel não iniciou:', e.message);
  });
  return server;
}
