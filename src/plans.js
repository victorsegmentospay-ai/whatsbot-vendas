import fs from 'node:fs';
import path from 'node:path';

const FILE = path.resolve('knowledge', 'planos.json');

export function loadPlans() {
  try {
    const plans = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(plans) ? plans.filter((p) => p.id && p.nome && Number(p.preco) > 0) : [];
  } catch (e) {
    console.warn('⚠️  Não consegui ler knowledge/planos.json:', e.message);
    return [];
  }
}

export const getPlan = (id) => loadPlans().find((p) => p.id === String(id).toLowerCase());

export const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function plansForPrompt() {
  const plans = loadPlans();
  if (!plans.length) return '(Nenhum plano cadastrado ainda. Diga que os valores serão enviados em instantes.)';
  return plans.map((p) => `- id "${p.id}": ${p.nome} — ${brl(p.preco)}. ${p.descricao || ''}`).join('\n');
}
