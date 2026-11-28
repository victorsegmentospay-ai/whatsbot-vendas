// Gerencia os agentes (um por número de WhatsApp).
// Cada agente vive em data/agents/<id>/ com: auth/, settings.json, oferta.md,
// planos.json, conversas.json, leads.csv e aprendizado.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Agent } from './agent.js';
import { orders } from './store.js';
import { loadSettings } from './config.js';

const ROOT = path.resolve('data', 'agents');
const TRASH = path.resolve('data', 'agentes_removidos');
const TEMPLATE_DIR = path.resolve('knowledge');
const agents = new Map();

const log = (...a) => console.log(new Date().toLocaleTimeString('pt-BR'), ...a);

function slug(s) {
  const base = String(s || 'agente').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'agente';
  return `${base}-${crypto.randomBytes(2).toString('hex')}`;
}

function copyTemplate(dir) {
  for (const f of ['oferta.md', 'planos.json']) {
    const src = path.join(TEMPLATE_DIR, f);
    const dst = path.join(dir, f);
    if (!fs.existsSync(dst) && fs.existsSync(src)) fs.copyFileSync(src, dst);
  }
}

/** Migra a instalação de agente único (versão anterior) para data/agents/principal. */
function migrateLegacy() {
  if (fs.existsSync(ROOT) && fs.readdirSync(ROOT).length) return;
  const hasLegacy = fs.existsSync('auth') || fs.existsSync(path.join('data', 'conversas.json'));
  if (!hasLegacy) return;
  const dir = path.join(ROOT, 'principal');
  fs.mkdirSync(dir, { recursive: true });
  log('📦 Migrando o número atual para o agente "principal"...');
  if (fs.existsSync('auth')) fs.renameSync('auth', path.join(dir, 'auth'));
  const oldConv = path.join('data', 'conversas.json');
  if (fs.existsSync(oldConv)) {
    try {
      const old = JSON.parse(fs.readFileSync(oldConv, 'utf8'));
      fs.writeFileSync(path.join(dir, 'conversas.json'), JSON.stringify({ chats: old.chats || {} }, null, 2));
      orders.importLegacy(Object.values(old.orders || {}).map((o) => ({ ...o, agentId: 'principal' })));
      fs.renameSync(oldConv, path.join('data', 'conversas.antigo.json'));
    } catch (e) { log('⚠️  Migração das conversas:', e.message); }
  }
  if (fs.existsSync(path.join('data', 'leads.csv'))) fs.renameSync(path.join('data', 'leads.csv'), path.join(dir, 'leads.csv'));
  copyTemplate(dir);
  const g = loadSettings();
  const keep = {};
  for (const k of ['BOT_NAME', 'OWNER_NUMBER']) if (g[k]) keep[k] = g[k];
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(keep, null, 2));
}

export async function loadAgents() {
  migrateLegacy();
  fs.mkdirSync(ROOT, { recursive: true });
  const ids = fs.readdirSync(ROOT).filter((d) => fs.statSync(path.join(ROOT, d)).isDirectory());
  if (!ids.length) {
    await createAgent('Agente 1');
    return list();
  }
  for (const id of ids) {
    const a = new Agent(id, path.join(ROOT, id));
    agents.set(id, a);
    a.start().catch((e) => a.log('❌ Não iniciou:', e.message));
  }
  return list();
}

export async function createAgent(name) {
  const id = slug(name);
  const dir = path.join(ROOT, id);
  fs.mkdirSync(dir, { recursive: true });
  copyTemplate(dir);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ BOT_NAME: String(name || 'Novo agente').slice(0, 60) }, null, 2));
  const a = new Agent(id, dir);
  agents.set(id, a);
  await a.start();
  log(`➕ Agente criado: ${a.name} (${id})`);
  return a;
}

/** Remove um agente: desconecta o WhatsApp e move a pasta para data/agentes_removidos (não apaga). */
export async function removeAgent(id) {
  const a = agents.get(id);
  if (!a) throw new Error('Agente não encontrado');
  await a.stop({ logout: true });
  agents.delete(id);
  fs.mkdirSync(TRASH, { recursive: true });
  fs.renameSync(a.dir, path.join(TRASH, `${id}-${Date.now()}`));
  log(`🗑️  Agente removido: ${a.name} (${id}) — arquivos guardados em data/agentes_removidos`);
}

export const getAgent = (id) => agents.get(id) || null;
export const list = () => [...agents.values()];

/** Pedido pago (webhook ou manual): entrega pelo agente que vendeu. */
export async function deliverOrder(order) {
  const a = agents.get(order.agentId) || [...agents.values()][0];
  if (!a) throw new Error('Nenhum agente para entregar o pedido');
  await a.deliver(order);
}

export async function stopAll() {
  await Promise.all([...agents.values()].map((a) => a.stop().catch(() => {})));
}
