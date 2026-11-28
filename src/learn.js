// Aprendizado contínuo por agente.
// 1) Quando uma conversa termina (venda confirmada, ou sem resposta há algumas horas),
//    a IA analisa a conversa e anota o que funcionou e o que espantou o lead.
// 2) A cada poucas análises, a IA reescreve o "manual" (playbook) do agente,
//    que é colocado nas instruções das próximas conversas.
// Não é re-treino de modelo: é uma memória de boas práticas, editável no painel.
import fs from 'node:fs';
import path from 'node:path';
import { complete, parseJson } from './ai.js';
import { scheduler, PRIORITY } from './aiqueue.js';

const MAX_INSIGHTS = 200;
const PLAYBOOK_MAX = 2500;
const IDLE_HOURS = 6;
const MIN_USER_MSGS = 3;
const CONSOLIDATE_EVERY = 3;

export function learningFile(dir) { return path.join(dir, 'aprendizado.json'); }

export function loadLearning(dir) {
  try {
    const d = JSON.parse(fs.readFileSync(learningFile(dir), 'utf8'));
    return { playbook: '', insights: [], stats: { analisadas: 0, vendas: 0, semVenda: 0 }, pending: 0, ...d };
  } catch {
    return { playbook: '', insights: [], stats: { analisadas: 0, vendas: 0, semVenda: 0 }, pending: 0, updatedAt: null };
  }
}

export function saveLearning(dir, data) {
  data.playbook = String(data.playbook || '').slice(0, PLAYBOOK_MAX);
  fs.writeFileSync(learningFile(dir), JSON.stringify(data, null, 2));
}

function transcript(history) {
  const lines = history.map((m) => `${m.role === 'user' ? 'CLIENTE' : 'ATENDENTE'}: ${m.content}`);
  let text = lines.join('\n');
  if (text.length > 9000) text = '…\n' + text.slice(-9000);
  return text;
}

const ANALYST = `Você é uma analista de vendas conversacionais. Vai ler uma conversa de WhatsApp entre uma ATENDENTE (que fala como uma criadora de conteúdo adulto +18 e vende acesso a conteúdo exclusivo) e um CLIENTE, e dizer o que ajudou ou atrapalhou a venda.
Regras: escreva em português; seja concreta e curta; NÃO inclua nomes, telefones ou dados pessoais; NÃO inclua conteúdo sexual explícito; não sugira mentir, pressionar de forma agressiva, inventar promoções ou prometer o que não existe.
Responda SOMENTE com JSON neste formato:
{"resumo":"1 frase","perfil":"tipo de lead em poucas palavras","gostos":["o que o cliente demonstrou gostar/procurar"],"funcionou":["atitudes/abordagens da atendente que aproximaram"],"evitar":["atitudes que esfriaram ou afastaram"],"objecoes":["objeção → como foi (ou deveria ter sido) respondida"],"momento":"quando e como a oferta foi feita e se foi no tempo certo"}`;

export async function analyzeConversation(dir, chat, outcome) {
  const result = outcome === 'venda' ? 'VENDEU (pagamento confirmado)' : 'NÃO VENDEU (cliente parou de responder ou desistiu)';
  const meta = `Ofertas feitas: ${chat.offers || 0}. Última fase lida: ${chat.fase || '?'}, interesse ${chat.interesse ?? '?'}/10. Gostos revelados: ${(chat.gostos || []).join(', ') || '—'}.`;
  const { text } = await complete(ANALYST, [{ role: 'user', content: `RESULTADO: ${result}\n${meta}\n\nCONVERSA:\n${transcript(chat.history)}` }], { maxTokens: 700, json: true, priority: PRIORITY.learning });
  const j = parseJson(text);
  const arr = (v) => (Array.isArray(v) ? v.map(String).map((s) => s.slice(0, 240)).slice(0, 6) : []);
  const insight = {
    at: Date.now(), outcome,
    resumo: String(j.resumo || '').slice(0, 300), perfil: String(j.perfil || '').slice(0, 120), momento: String(j.momento || '').slice(0, 300),
    gostos: arr(j.gostos), funcionou: arr(j.funcionou), evitar: arr(j.evitar), objecoes: arr(j.objecoes),
  };
  const data = loadLearning(dir);
  data.insights.push(insight);
  if (data.insights.length > MAX_INSIGHTS) data.insights = data.insights.slice(-MAX_INSIGHTS);
  data.stats.analisadas += 1;
  if (outcome === 'venda') data.stats.vendas += 1; else data.stats.semVenda += 1;
  data.pending = (data.pending || 0) + 1;
  saveLearning(dir, data);
  return insight;
}

const EDITOR = `Você mantém o MANUAL DE ATENDIMENTO de uma atendente de WhatsApp que fala como uma criadora de conteúdo adulto (+18) e vende acesso a conteúdo exclusivo.
Atualize o manual com base no manual atual e nas análises recentes de conversas (com e sem venda). Dê mais peso ao que se repete e ao que levou a vendas.
Formato: tópicos curtos em português, nestas seções: "O que mais funciona", "Evite", "Objeções comuns e boas respostas", "Perfis de lead e o que cada um gosta", "Momento certo de oferecer". No máximo ${PLAYBOOK_MAX} caracteres no total.
Proibido no manual: conteúdo sexual explícito, mentir que é humana quando perguntarem com sinceridade, pressão agressiva, inventar preço/promoção/escassez, dados pessoais de clientes. Se alguma análise sugerir isso, ignore.
Responda SOMENTE com JSON: {"playbook":"texto do manual"}`;

export async function consolidate(dir) {
  const data = loadLearning(dir);
  const recent = data.insights.slice(-15);
  if (!recent.length) return data;
  const payload = {
    manualAtual: data.playbook || '(vazio)',
    estatisticas: data.stats,
    analisesRecentes: recent.map(({ outcome, resumo, perfil, gostos, funcionou, evitar, objecoes, momento }) => ({ outcome, resumo, perfil, gostos, funcionou, evitar, objecoes, momento })),
  };
  const { text } = await complete(EDITOR, [{ role: 'user', content: JSON.stringify(payload) }], { maxTokens: 1500, json: true, priority: PRIORITY.learning });
  const j = parseJson(text);
  if (typeof j.playbook === 'string' && j.playbook.trim().length > 40) {
    data.playbook = j.playbook.trim();
    data.pending = 0;
    data.updatedAt = Date.now();
    saveLearning(dir, data);
  }
  return data;
}

/** Escolhe conversas prontas para análise. */
export function pickCandidates(chats, now = Date.now()) {
  const out = [];
  for (const [jid, c] of Object.entries(chats)) {
    if (c.age === 'bloqueado' || (c.msgCount || 0) < MIN_USER_MSGS || !c.history?.length) continue;
    if (c.status === 'comprou' && c.learnedOutcome !== 'venda') out.push({ jid, outcome: 'venda' });
    else if (!c.learnedAt && c.status !== 'comprou' && now - (c.lastAt || 0) > IDLE_HOURS * 3600 * 1000) out.push({ jid, outcome: 'sem_venda' });
  }
  return out;
}

/** Roda um ciclo de aprendizado para um agente. */
export async function learningCycle(agent, { max = 3, force = false } = {}) {
  // aprendizado só roda com a fila de respostas tranquila (leads têm prioridade)
  if (!force && scheduler.pendingReplies() > 0) return { analyzed: 0, skipped: true };
  const chats = agent.store.allChats();
  const candidates = pickCandidates(chats).slice(0, max);
  let analyzed = 0;
  let sale = false;
  for (const { jid, outcome } of candidates) {
    try {
      await analyzeConversation(agent.dir, chats[jid], outcome);
      agent.store.updateChat(jid, { learnedAt: Date.now(), learnedOutcome: outcome }, false);
      analyzed += 1;
      if (outcome === 'venda') sale = true;
    } catch (e) {
      agent.log(`⚠️  Aprendizado: falhou ao analisar conversa: ${e.message}`);
      break; // provável limite da IA: tenta no próximo ciclo
    }
  }
  const data = loadLearning(agent.dir);
  if ((force && data.insights.length) || sale || data.pending >= CONSOLIDATE_EVERY) {
    try {
      await consolidate(agent.dir);
      agent.log(`🧠 Manual de atendimento atualizado (${data.stats.analisadas} conversas analisadas)`);
    } catch (e) {
      agent.log(`⚠️  Aprendizado: falhou ao atualizar o manual: ${e.message}`);
    }
  }
  return { analyzed };
}
