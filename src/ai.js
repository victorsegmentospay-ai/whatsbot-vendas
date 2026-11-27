import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { config } from './config.js';

const client = new Anthropic({ apiKey: config.apiKey });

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

/**
 * Gera a resposta para o histórico do chat.
 * @returns {{ parts: string[], status: string|null, human: boolean }}
 */
export async function generateReply(history, leadName) {
  const messages = history.map(({ role, content }) => ({ role, content }));
  const res = await client.messages.create({
    model: config.model,
    max_tokens: 600,
    system: systemPrompt(leadName),
    messages,
  });

  const raw = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  return parseReply(raw);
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
