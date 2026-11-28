import fs from 'node:fs';
import path from 'node:path';

/** Itens ativos (com preço). Use { all: true } para incluir os sem preço (painel). */
export function loadPlans(dir, { all = false } = {}) {
  try {
    const plans = JSON.parse(fs.readFileSync(path.join(dir, 'planos.json'), 'utf8'));
    return Array.isArray(plans) ? plans.filter((p) => p.id && p.nome && (all || Number(p.preco) > 0)) : [];
  } catch {
    return [];
  }
}

export const getPlan = (dir, id) => loadPlans(dir).find((p) => p.id === String(id).toLowerCase());

export const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Preço mínimo negociável de um plano (nunca abaixo do piso global). */
export function minPrice(plan, floor = 5) {
  const own = Number(plan.precoMinimo);
  const m = own > 0 ? own : floor;
  return Math.min(Number(plan.preco), Math.max(m, floor > 0 ? Math.min(floor, Number(plan.preco)) : 0));
}

export function plansForPrompt(dir, { negotiation = false, floor = 5 } = {}) {
  const plans = loadPlans(dir);
  if (!plans.length) return '(Nenhum plano cadastrado ainda. Diga que os valores serão enviados em instantes.)';
  const line = (p) => `- id "${p.id}": ${p.nome} — ${brl(p.preco)}${negotiation ? ` (mínimo aceitável: ${brl(minPrice(p, floor))}, NÃO revele)` : ''}. ${p.descricao || ''}`;
  const subs = plans.filter((p) => !['pack', 'chamada'].includes(p.tipo));
  const packs = plans.filter((p) => p.tipo === 'pack');
  const calls = plans.filter((p) => p.tipo === 'chamada');
  const callLine = (p) => line(p).replace(`: ${p.nome}`, `: ${p.nome}${p.duracao ? ` (${p.duracao} min)` : ''}`);
  let out = '';
  if (subs.length) out += `ASSINATURAS (acesso por período):\n${subs.map(line).join('\n')}\n`;
  if (packs.length) out += `PACKS (compra avulsa de um conjunto de conteúdo, acesso permanente àquele pack):\n${packs.map(line).join('\n')}\n`;
  if (calls.length) out += `CHAMADAS DE VÍDEO (ao vivo, só vocês dois, agendadas depois do pagamento):\n${calls.map(callLine).join('\n')}`;
  return out.trim();
}
