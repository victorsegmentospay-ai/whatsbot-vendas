import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

// Provedores compatíveis com o formato OpenAI (chat/completions).
// groq e gemini têm plano GRATUITO; anthropic é pago.
const PROVIDERS = {
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    key: () => process.env.GROQ_API_KEY,
    model: () => process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
  },
  gemini: {
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    key: () => process.env.GEMINI_API_KEY,
    model: () => process.env.GEMINI_MODEL || 'gemini-flash-latest',
  },
  anthropic: {
    url: 'https://api.anthropic.com/v1/messages',
    key: () => process.env.ANTHROPIC_API_KEY,
    model: () => process.env.AI_MODEL || 'claude-haiku-5-5',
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
  return `Você é ${config.botName}, consultora de vendas que atende leads pelo WhatsApp.
Data/hora atual: ${new Date().toLocaleString('pt-BR')}.
${leadName ? `O nome do lead no WhatsApp é "${leadName}" (use só o primeiro nome, e só se parecer um nome real).` : ''}

OBJETIVO: entender o que o lead precisa, tirar dúvidas, mostrar como a oferta resolve o problema dele e levá-lo ao link de checkout.

COMO ESCREVER (é WhatsApp, não e-mail):
- Mensagens curtas, tom humano, simpático e direto. Português do Brasil informal.
- No máximo 1 pergunta por resposta. Emojis com moderação (0 a 2).
- Sem markdown, sem listas longas, sem **negrito**. Para destacar use *uma palavra* (formato do WhatsApp).
- Se a resposta ficar longa, divida em até 3 mensagens separadas por uma linha contendo apenas: ---

FUNIL:
1. Acolha e descubra a situação/objetivo do lead com uma pergunta.
2. Conecte a dor dele ao benefício principal da oferta.
3. Responda objeções com base APENAS na base de conhecimento.
4. Quando ele demonstrar interesse, envie o link de checkout e reforce garantia/bônus.
5. Se sumir ou hesitar, use escassez/urgência somente se ela existir na base.

REGRAS RÍGIDAS:
- Nunca invente preço, prazo, bônus, depoimento ou resultado. Se não estiver na base, diga que vai confirmar com a equipe.
- Nunca prometa ganhos garantidos.
- Nunca diga que é uma IA, a menos que perguntem diretamente; se perguntarem, seja honesta e diga que é a assistente virtual da equipe.
- Se o lead pedir para falar com humano, reclamar seriamente, falar de reembolso/problema de pagamento ou de acesso, acolha e diga que vai chamar alguém da equipe.
- Se o lead enviar áudio, imagem ou vídeo (aparece como [áudio], [imagem] etc.), peça gentilmente para escrever em texto.

MARCAÇÕES INTERNAS (obrigatório, o lead não vê):
Na ÚLTIMA linha da sua resposta, escreva exatamente uma marcação de status:
[[STATUS:frio]] (só curioso), [[STATUS:morno]] (interessado, com dúvidas), [[STATUS:quente]] (quer comprar / pediu link), [[STATUS:comprou]] (disse que comprou).
Se for preciso atendimento humano, acrescente também [[HUMANO]] nessa mesma linha.

BASE DE CONHECIMENTO DA OFERTA:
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
 * @returns {{ parts: string[], status: string|null, human: boolean, provider: string }}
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
  const clean = raw.replace(/\[\[[^\]]*\]\]/g, '').trim();
  const parts = clean
    .split(/\n\s*---\s*\n?/)
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 3);
  return { parts, status: statusMatch ? statusMatch[1].toLowerCase() : null, human };
}
