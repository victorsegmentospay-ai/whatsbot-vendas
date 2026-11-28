import fs from 'node:fs';
import path from 'node:path';

export function loadPlans(dir) {
  try {
    const plans = JSON.parse(fs.readFileSync(path.join(dir, 'planos.json'), 'utf8'));
    return Array.isArray(plans) ? plans.filter((p) => p.id && p.nome && Number(p.preco) > 0) : [];
  } catch {
    return [];
  }
}

export const getPlan = (dir, id) => loadPlans(dir).find((p) => p.id === String(id).toLowerCase());

export const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function plansForPrompt(dir) {
  const plans = loadPlans(dir);
  if (!plans.length) return '(Nenhum plano cadastrado ainda. Diga que os valores serão enviados em instantes.)';
  return plans.map((p) => `- id "${p.id}": ${p.nome} — ${brl(p.preco)}. ${p.descricao || ''}`).join('\n');
}
