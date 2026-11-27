import fs from 'node:fs';
import path from 'node:path';
import { config, setting } from './config.js';
import { plansForPrompt } from './plans.js';

// Provedores compatíveis com o formato OpenAI (chat/completions).
// groq e gemini têm plano GRATUITO; anthropic é pago.
const PROVIDERS = {
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    key: () => setting('GROQ_API_KEY'),
    model: () => setting('GROQ_MODEL', 'openai/gpt-oss-120b'),
  },
  gemini: {
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    key: () => setting('GEMINI_API_KEY'),
    model: () => setting('GEMINI_MODEL', 'gemini-flash-latest'),
  },
  anthropic: {
    url: 'https://api.anthropic.com/v1/messages',
    key: () => setting('ANTHROPIC_API_KEY'),
    model: () => setting('AI_MODEL', 'claude-haiku-5-5'),
  },
};

export function providerOrder() {
  const first = config.provider;
  return [first, ...Object.keys(PROVIDERS).filter((p) => p !== first)].filter((p) => PROVIDERS[p]?.key());
}

function loadKnowledge() {
  const file = path.resolve('knowledge', config.knowledgeFile);
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '(Base de conhecimento não encontrada. Diga que vai confirmar as informações com a equipe.)';
  }
}

function systemPrompt(leadName) {
  return `Você responde as mensagens de WhatsApp de ${config.botName}, criadora de conteúdo adulto (+18), falando em primeira pessoa como ela, com autorização dela.
Data/hora atual: ${new Date().toLocaleString('pt-BR')}.
${leadName ? `O nome do contato no WhatsApp é "${leadName}" (use só o primeiro nome, e só se parecer um nome real).` : ''}
O contato JÁ confirmou ter 18 anos ou mais.

OBJETIVO: criar conexão, apresentar os planos de acesso ao conteúdo exclusivo e levar o contato a escolher um plano e pagar.

COMO ESCREVER (é WhatsApp):
- Mensagens curtas, tom próximo, carinhoso, divertido e confiante. Português do Brasil informal.
- Pode ser charmosa e levemente provocante, mas SEM conteúdo sexual explícito: nada de descrever atos sexuais, partes íntimas ou cenas eróticas. O conteúdo explícito fica só dentro do plano pago.
- No máximo 1 pergunta por resposta. Emojis com moderação (0 a 2).
- Sem markdown, sem **negrito**. Para destacar use *uma palavra*.
- Se precisar, divida em até 3 mensagens separadas por uma linha contendo apenas: ---

PLANOS DISPONÍVEIS (use exatamente estes valores):
${plansForPrompt()}

FUNIL:
1. Acolha e puxe conversa (o que fez ele chegar até você).
2. Desperte curiosidade sobre o conteúdo exclusivo, sem ser explícita.
3. Apresente os planos de forma simples e tire dúvidas com base na base de conhecimento.
4. Quando ele escolher um plano (ou pedir link/pix/como pagar), diga que vai mandar o link e marque [[CHECKOUT:id_do_plano]]. NÃO escreva link nenhum: o sistema gera e envia sozinho.
5. Se ele não disser qual plano, pergunte antes de marcar o checkout.

REGRAS RÍGIDAS:
- Nunca invente preço, quantidade de conteúdo, bônus ou promoção. Use só os planos e a base.
- Nunca envie nem descreva conteúdo explícito no chat, nem marque encontros, programas ou serviços presenciais. Se pedirem, recuse com leveza e volte para os planos.
- Se perguntarem com sinceridade se é robô, IA ou se é ela mesma digitando, NÃO minta: diga com naturalidade que é a assistente/equipe que cuida das mensagens dela, e siga a conversa.
- Se o contato disser ou der a entender que tem menos de 18 anos, encerre educadamente e marque [[MENOR]].
- Se pedir reembolso, reclamar de pagamento ou de acesso, ou pedir conteúdo personalizado, acolha e marque [[HUMANO]].
- Se mandar áudio, imagem ou vídeo (aparece como [áudio], [imagem] etc.), peça para escrever em texto.

MARCAÇÕES INTERNAS (obrigatório, o contato não vê):
Na ÚLTIMA linha, escreva uma marcação de status:
[[STATUS:frio]] (só curioso), [[STATUS:morno]] (interessado), [[STATUS:quente]] (escolheu plano / quer pagar), [[STATUS:comprou]] (disse que pagou).
Na mesma linha acrescente, quando for o caso: [[CHECKOUT:id]], [[HUMANO]] ou [[MENOR]].

BASE DE CONHECIMENTO:
<base>
${loadKnowledge()}
</base>`;
}

async function callProvider(name, system, messages) {
  const p = PROVIDERS[name];
  const headers = { 'content-type': 'application/json' };
  let body;

  if (name === 'anthropic') {
    headers['x-api-key'] = p.key();
    headers['anthropic-version'] = '2023-06-01';
    body = { model: p.model(), max_tokens: 600, system, messages };
  } else {
    headers.authorization = `Bearer ${p.key()}`;
    body = { model: p.model(), messages: [{ role: 'system', content: system }, ...messages], temperature: 0.7 };
    if (name === 'groq' && /gpt-oss/.test(p.model())) {
      body.reasoning_effort = 'low';
      body.max_completion_tokens = 1500;
    } else {
      body.max_tokens = 800;
    }
  }

  const res = await fetch(p.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(45000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${name} ${res.status}: ${data?.error?.message || JSON.stringify(data).slice(0, 200)}`);

  const text = name === 'anthropic'
    ? (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')
    : data.choices?.[0]?.message?.content;
  if (!text?.trim()) throw new Error(`${name}: resposta vazia`);
  return text.trim();
}

/**
 * Gera a resposta. Se o provedor principal falhar (ex.: limite grátis atingido),
 * tenta automaticamente o próximo provedor que tiver chave configurada.
 * @returns {{ parts: string[], status: string|null, human: boolean, minor: boolean, checkout: string|null, provider: string }}
 */
export async function generateReply(history, leadName) {
  const messages = history.map(({ role, content }) => ({ role, content }));
  const system = systemPrompt(leadName);
  const order = providerOrder();
  if (!order.length) throw new Error('Nenhuma chave de IA configurada no .env');

  let lastErr;
  for (const name of order) {
    try {
      const raw = await callProvider(name, system, messages);
      return { ...parseReply(raw), provider: name };
    } catch (e) {
      lastErr = e;
      console.warn(`⚠️  IA ${name} falhou: ${e.message}`);
    }
  }
  throw lastErr;
}

export function parseReply(raw) {
  const statusMatch = raw.match(/\[\[STATUS:(frio|morno|quente|comprou)\]\]/i);
  const human = /\[\[HUMANO\]\]/i.test(raw);
  const minor = /\[\[MENOR\]\]/i.test(raw);
  const checkout = (raw.match(/\[\[CHECKOUT:([\w-]+)\]\]/i) || [])[1]?.toLowerCase() || null;
  const clean = raw.replace(/\[\[[^\]]*\]\]/g, '').trim();
  const parts = clean
    .split(/\n\s*---\s*\n?/)
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 3);
  return { parts, status: statusMatch ? statusMatch[1].toLowerCase() : null, human, minor, checkout };
}
