// Painel de administração + API + webhook do gateway.
import http from 'node:http';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, setting, loadSettings, saveSettings, SETTINGS_FIELDS, SECRET_FIELDS, AGENT_FIELDS } from './config.js';
import { loadPlans } from './plans.js';
import { parseWebhook } from './payments.js';
import { generateReply } from './ai.js';
import { orders } from './store.js';
import { loadLearning, saveLearning } from './learn.js';
import { list, getAgent, createAgent, removeAgent, deliverOrder } from './agents.js';
import { scheduler } from './aiqueue.js';
import { appKeys, checkToken, addDevice, removeDevice, listDevices, listEvents, notify, APP_URL } from './notify.js';
import { loadPreviews, addPreviewFromStream, updatePreview, removePreview, previewFile } from './previews.js';

const ADMIN_HTML = path.resolve('public', 'admin.html');
const MAX_BODY = 1024 * 1024;

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Corpo muito grande')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req, limit) {
  const raw = await readBody(req, limit);
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return Object.fromEntries(new URLSearchParams(raw)); }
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

function globalSettings() {
  const s = loadSettings();
  const values = {};
  const secretsSet = {};
  for (const k of SETTINGS_FIELDS) {
    if (SECRET_FIELDS.includes(k)) { secretsSet[k] = Boolean(setting(k)); values[k] = ''; } else values[k] = s[k] ?? process.env[k] ?? '';
  }
  return { values, secretsSet };
}

function validatePlans(plans) {
  if (!Array.isArray(plans)) throw new Error('A lista de planos precisa ser um array');
  const ids = new Set();
  return plans.map((p, i) => {
    const id = String(p.id || '').trim().toLowerCase().replace(/[^\w-]/g, '');
    if (!id) throw new Error(`Plano ${i + 1}: falta o identificador`);
    if (ids.has(id)) throw new Error(`Identificador repetido: ${id}`);
    ids.add(id);
    const rawPreco = String(p.preco ?? '').trim();
    const preco = rawPreco === '' ? '' : Number(rawPreco.replace(',', '.'));
    if (!p.nome) throw new Error(`Item "${id}": falta o nome`);
    if (preco !== '' && !(preco > 0)) throw new Error(`"${p.nome}": preço inválido (deixe vazio para manter o item inativo)`);
    const tipo = ['pack', 'chamada', 'mimo'].includes(p.tipo) ? p.tipo : 'assinatura';
    const duracao = tipo === 'chamada' ? Math.max(1, Math.round(Number(String(p.duracao ?? '').replace(',', '.')) || 0)) : '';
    if (tipo === 'chamada' && !(Number(p.duracao) > 0)) throw new Error(`"${p.nome}": informe a duração da chamada em minutos`);
    let precoMinimo = Number(String(p.precoMinimo ?? '').replace(',', '.'));
    if (!(precoMinimo > 0)) precoMinimo = '';
    else if (tipo !== 'mimo' && preco !== '' && precoMinimo > preco) throw new Error(`"${p.nome}": o mínimo negociável não pode ser maior que o preço`);
    else if (precoMinimo < 5) throw new Error(`"${p.nome}": o mínimo não pode ser menor que R$ 5,00`);
    if (tipo === 'mimo' && precoMinimo === '') precoMinimo = 5;
    return { id, tipo, duracao, nome: String(p.nome), preco, precoMinimo, descricao: String(p.descricao || ''), checkoutUrl: String(p.checkoutUrl || ''), entrega: String(p.entrega || ''), previa: tipo === 'mimo' ? String(p.previa || '') : '' };
  });
}

function agentState(a) {
  const learning = loadLearning(a.dir);
  return {
    ...a.publicStatus(),
    settings: Object.fromEntries(AGENT_FIELDS.map((k) => [k, a.settings[k] ?? ''])),
    oferta: a.readOferta(),
    planos: loadPlans(a.dir, { all: true }),
    chats: a.store.listChats().slice(0, 300),
    previas: loadPreviews(a.dir).map(({ arquivo, ...p }) => p),
    learningData: { playbook: learning.playbook, stats: learning.stats, updatedAt: learning.updatedAt, pending: learning.pending,
      recentes: learning.insights.slice(-10).reverse() },
  };
}

export function startServer({ net }) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = `${req.method} ${url.pathname}`;
    const need = () => {
      const a = getAgent(url.searchParams.get('agent'));
      if (!a) throw new Error('Agente não encontrado');
      return a;
    };
    try {
      // ---- webhook do gateway (protegido por segredo + token do pedido) ----
      if (url.pathname === '/webhook/pagamento' && req.method === 'POST') {
        const secret = setting('WEBHOOK_SECRET');
        if (!secret || !safeEqual(url.searchParams.get('secret') || '', secret)) return send(res, 401, { ok: false });
        const info = parseWebhook(await readJson(req));
        const order = orders.find(info);
        if (order?.webhookToken && info.token !== order.webhookToken) {
          console.log(`⚠️  Webhook com token inválido para o pedido ${order.ref} — ignorado`);
          return send(res, 401, { ok: false });
        }
        console.log(`💳 Webhook: ref=${info.ref} id=${info.gatewayId} status=${info.status} → ${order ? order.ref : 'pedido não encontrado'}`);
        if (order && info.paid && order.status !== 'pago') await deliverOrder(order);
        else if (order && !info.paid) orders.update(order.ref, { gatewayStatus: info.status });
        return send(res, 200, { ok: true });
      }
      if (route === 'GET /health') return send(res, 200, { ok: true });

      // ---- app do celular (PWA): acesso pelo túnel com token ----
      if (url.pathname.startsWith('/api/app/')) {
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, x-app-token', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
        if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
        const reply = (code, data) => { res.writeHead(code, { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
        if (!checkToken(req.headers['x-app-token'])) return reply(401, { error: 'Aparelho não pareado. Gere um novo código no painel do Mac.' });
        if (route === 'GET /api/app/info') return reply(200, { ok: true, vapid: appKeys().pub, agentes: list().map((a) => a.publicStatus()) });
        if (route === 'POST /api/app/subscribe') {
          const { sub, nome } = await readJson(req, 64 * 1024);
          const id = addDevice(sub, nome);
          console.log(`📱 Aparelho pareado ao app: ${nome || id}`);
          return reply(200, { ok: true, id });
        }
        if (route === 'POST /api/app/test') { const n = await notify('teste', '🔔 Notificação de teste', 'Tudo certo! Você vai receber os avisos do bot aqui.'); return reply(200, { ok: true, enviados: n }); }
        if (route === 'GET /api/app/feed') {
          const all = orders.list();
          const pagos = all.filter((o) => o.status === 'pago');
          const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
          const pagosHoje = pagos.filter((o) => (o.paidAt || 0) >= hoje.getTime());
          const soma = (l) => Math.round(l.reduce((s, o) => s + Number(o.valor || 0), 0) * 100) / 100;
          return reply(200, {
            ok: true,
            resumo: { hoje: soma(pagosHoje), vendasHoje: pagosHoje.length, total: soma(pagos), vendas: pagos.length, pendentes: all.filter((o) => o.status !== 'pago' && Date.now() - (o.createdAt || o.criadoEm || 0) < 24 * 3600e3).length },
            agentes: list().map((a) => ({ nome: a.name, estado: a.publicStatus().state })),
            eventos: listEvents(80),
          });
        }
        return reply(404, { error: 'Rota do app não encontrada' });
      }

      // ---- painel: só local (ou com senha) ----
      const viaTunnel = Boolean(req.headers['cf-ray'] || req.headers['cf-connecting-ip']);
      if (viaTunnel && !config.adminPassword) return send(res, 403, { error: 'Painel disponível só no computador do bot' });
      if (!authorized(req)) {
        res.writeHead(401, { 'www-authenticate': 'Basic realm="Painel do bot"' });
        return res.end('Senha necessária');
      }

      if (route === 'GET /api/pareamento') {
        const base = process.env.PUBLIC_URL || '';
        if (!base) return send(res, 200, { ok: false, error: 'O túnel ainda não está ativo. Aguarde alguns segundos e tente de novo.', aparelhos: listDevices().map(({ sub, ...d }) => d) });
        const link = `${APP_URL}#b=${encodeURIComponent(base)}&t=${encodeURIComponent(appKeys().token)}`;
        const qr = await QRCode.toDataURL(link, { margin: 1, width: 300 });
        return send(res, 200, { ok: true, link, qr, aparelhos: listDevices().map(({ sub, ...d }) => d) });
      }
      if (route === 'POST /api/pareamento/teste') { const n = await notify('teste', '🔔 Notificação de teste', 'Tudo certo! Você vai receber os avisos do bot aqui.'); return send(res, 200, { ok: true, enviados: n }); }
      if (route === 'POST /api/pareamento/remover') { removeDevice((await readJson(req)).id); return send(res, 200, { ok: true }); }
      if (route === 'GET /' || route === 'GET /admin') return send(res, 200, fs.readFileSync(ADMIN_HTML, 'utf8'), 'text/html; charset=utf-8');

      // ---- global ----
      if (route === 'GET /api/overview') {
        return send(res, 200, {
          agents: list().map((a) => a.publicStatus()),
          settings: globalSettings(),
          tunnelUrl: net.tunnelUrl,
          aiConfigured: config.hasAnyKey,
          orders: orders.list().slice(0, 500),
        });
      }
      if (route === 'GET /api/status') return send(res, 200, { agents: list().map((a) => a.publicStatus()), tunnelUrl: net.tunnelUrl, ia: scheduler.status() });
      if (route === 'POST /api/settings') {
        const body = await readJson(req);
        const patch = {};
        for (const k of SETTINGS_FIELDS) {
          if (!(k in body)) continue;
          if (SECRET_FIELDS.includes(k) && !body[k]) continue; // vazio = manter
          patch[k] = body[k];
        }
        saveSettings(patch);
        return send(res, 200, { ok: true });
      }
      if (route === 'POST /api/orders/mark-paid') {
        const { ref } = await readJson(req);
        const order = orders.find({ ref });
        if (!order) throw new Error('Pedido não encontrado');
        if (order.status !== 'pago') await deliverOrder(order);
        return send(res, 200, { ok: true });
      }

      // ---- agentes ----
      if (route === 'POST /api/agents') {
        const { name } = await readJson(req);
        if (!String(name || '').trim()) throw new Error('Dê um nome ao agente');
        const a = await createAgent(String(name).trim());
        return send(res, 200, { ok: true, id: a.id });
      }
      if (route === 'POST /api/agents/remove') {
        const { id } = await readJson(req);
        await removeAgent(id);
        return send(res, 200, { ok: true });
      }
      if (route === 'GET /api/agent') return send(res, 200, agentState(need()));
      if (route === 'POST /api/agent/settings') {
        const a = need();
        a.saveSettings(await readJson(req));
        return send(res, 200, { ok: true });
      }
      if (route === 'POST /api/agent/oferta') {
        const a = need();
        const { texto } = await readJson(req);
        if (typeof texto !== 'string') throw new Error('Texto inválido');
        fs.writeFileSync(path.join(a.dir, 'oferta.md'), texto);
        return send(res, 200, { ok: true });
      }
      if (route === 'POST /api/agent/planos') {
        const a = need();
        const clean = validatePlans((await readJson(req)).planos);
        fs.writeFileSync(path.join(a.dir, 'planos.json'), JSON.stringify(clean, null, 2));
        return send(res, 200, { ok: true, planos: clean });
      }
      if (route === 'POST /api/agent/previas') {
        const a = need();
        const sp = url.searchParams;
        const item = await addPreviewFromStream(a.dir, req, { nome: sp.get('nome') || '', legenda: sp.get('legenda') || '', quando: sp.get('quando') || '', unica: sp.get('unica') !== 'false' });
        a.log?.(`🖼️  Nova prévia ${item.id} (${item.tipo === 'video' ? 'vídeo' : 'foto'}, ${(item.bytes / 1048576).toFixed(1)} MB)`);
        return send(res, 200, { ok: true, id: item.id, tipo: item.tipo });
      }
      if (route === 'POST /api/agent/previas/update') {
        const a = need();
        const { id, ...patch } = await readJson(req);
        updatePreview(a.dir, id, patch);
        return send(res, 200, { ok: true });
      }
      if (route === 'POST /api/agent/previas/remove') {
        const a = need();
        removePreview(a.dir, (await readJson(req)).id);
        return send(res, 200, { ok: true });
      }
      if (route === 'GET /api/agent/previa') {
        const a = need();
        const p = previewFile(a.dir, url.searchParams.get('id'));
        if (!p) return send(res, 404, { error: 'Prévia não encontrada' });
        res.writeHead(200, { 'content-type': p.mime, 'cache-control': 'private, max-age=300' });
        return fs.createReadStream(p.path).pipe(res);
      }
      if (route === 'POST /api/agent/reconnect') {
        const a = need();
        await a.stop();
        await a.start();
        return send(res, 200, { ok: true });
      }
      if (route === 'POST /api/agent/logout') {
        const a = need();
        await a.stop({ logout: true });
        fs.rmSync(a.authDir, { recursive: true, force: true });
        await a.start();
        return send(res, 200, { ok: true });
      }
      if (route === 'GET /api/agent/chat') return send(res, 200, { history: need().store.getHistory(url.searchParams.get('jid')) });
      if (route === 'POST /api/agent/chat/pause') { const a = need(); const { jid } = await readJson(req); a.store.pause(jid, 100 * 365 * 24 * 3600 * 1000); return send(res, 200, { ok: true }); }
      if (route === 'POST /api/agent/chat/resume') { const a = need(); const { jid } = await readJson(req); a.store.resume(jid); if (a.store.getChat(jid).history?.at(-1)?.role === 'user') setTimeout(() => a.flush(jid).catch(() => {}), 1500); return send(res, 200, { ok: true }); }
      if (route === 'POST /api/agent/simular') {
        const a = need();
        const { history, state } = await readJson(req);
        if (!Array.isArray(history) || !history.length) throw new Error('Histórico vazio');
        return send(res, 200, await generateReply(a.context(), history.slice(-40), 'Cliente Teste', state || null));
      }
      if (route === 'POST /api/agent/learning') {
        const a = need();
        const { playbook } = await readJson(req);
        const data = loadLearning(a.dir);
        if (typeof playbook === 'string') { data.playbook = playbook; data.updatedAt = Date.now(); }
        saveLearning(a.dir, data);
        return send(res, 200, { ok: true });
      }
      if (route === 'POST /api/agent/learning/run') {
        const a = need();
        const r = await a.learnNow({ max: 5, force: true });
        return send(res, 200, { ok: true, ...r });
      }

      return send(res, 404, { error: 'Não encontrado' });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  });

  const host = setting('HOST', '127.0.0.1');
  server.requestTimeout = 15 * 60 * 1000; // uploads grandes de prévias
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
