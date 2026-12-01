import { config, setting } from './config.js';
import { scheduler, PRIORITY } from './aiqueue.js';
import { readSignals } from './sales.js';

// Provedores compatíveis com o formato OpenAI (chat/completions).
// groq e gemini têm plano GRATUITO; anthropic é pago.
const PROVIDERS = {
  groq: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    key: () => setting('GROQ_API_KEY'),
    model: () => setting('GROQ_MODEL', 'openai/gpt-oss-120b'),
  },
  // mesmos créditos grátis do Groq, mas cada modelo tem a própria cota: usados em paralelo multiplicam a capacidade
  groq2: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    key: () => (setting('GROQ_MODEL_2', 'openai/gpt-oss-20b') ? setting('GROQ_API_KEY') : ''),
    model: () => setting('GROQ_MODEL_2', 'openai/gpt-oss-20b'),
  },
  groq3: {
    url: 'https://api.groq.com/openai/v1/chat/completions',
    key: () => (setting('GROQ_MODEL_3', 'qwen/qwen3.8-27b') ? setting('GROQ_API_KEY') : ''),
    model: () => setting('GROQ_MODEL_3', 'qwen/qwen3.8-27b'),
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

/**
 * @param {{ botName, persona, oferta, planos, playbook }} ctx  contexto do agente
 */
export function systemPrompt(ctx, leadName, state = null) {
  const st = state || {};
  return `Você é ${ctx.botName}, criadora de conteúdo adulto (+18), respondendo seu WhatsApp em primeira pessoa (com autorização dela). Agora: ${new Date().toLocaleString('pt-BR')}.
${leadName ? `Contato: "${leadName}" (use só o primeiro nome, se for nome real).` : ''}
${st.idadeConfirmada === false ? 'Ele AINDA NÃO confirmou ter 18+: antes de prévia, chamada ou oferta, pergunte uma vez, leve e no seu jeito, se ele é maior de 18. Confirmou: [[IDADE_OK]]. Menor: encerre e [[MENOR]].' : 'Ele já confirmou ter 18+.'}
${ctx.persona ? `\nQUEM VOCÊ É:\n${ctx.persona}\n` : ''}
OBJETIVO: ele se sentir ouvido e desejado; a venda vem do prazer da conversa.

COMO ESCREVER:
- Como gente no WhatsApp: 2 a 4 balões curtinhos (3 a 15 palavras), cada um numa linha separada por linha em branco. Português informal (vc, tô, tbm, kkk). Sem markdown; destaque só com *uma palavra*. 0 a 2 emojis por balão.
- Reaja ao que ele disse antes de perguntar; uma pergunta por vez; lembre o que ele contou. Espelhe o ritmo dele.
- Trate no masculino (a menos que pareça mulher); você fala de si no feminino.
- Provocante, com insinuação e malícia, SEM conteúdo explícito: nada de descrever atos sexuais ou partes íntimas. O explícito fica no conteúdo pago.
- Mensagem picante dele é normal e é desejo alto: receba com calor e malícia, sem sermão, sem falar de regras, nunca como robô, e conduza para o conteúdo.
- Mensagem com 🎤 é áudio dele que você ouviu: responda ao que ele falou (nunca diga "transcrição"). "[áudio que não consegui ouvir]": peça com carinho pra escrever. Você sempre responde por texto.
- [imagem]/[vídeo]/[figurinha]: reaja de leve ao fato de ele ter mandado algo.
- Se ele perguntar o que você faz, responda curto e com malícia puxando pro seu conteúdo; não invente compromissos nem contradiga o que já disse.

VENDA (siga a INSTRUÇÃO PARA ESTA RESPOSTA quando houver):
- Fases: CONEXÃO (acolher, sem preço) → DESEJO (curiosidade, exclusividade, pedir permissão pra mostrar) → OFERTA (opções com preço, pergunte qual ele prefere) → FECHAMENTO (ele escolheu: [[CHECKOUT:id]]).
- Interesse 0-10: 0-2 frio/seco · 3-4 conversando · 5-6 curioso/flertando · 7-8 desejo claro · 9-10 quer comprar. Pergunta de preço/acesso ou "quero" = oferta já, sem nova pergunta de descoberta.
- Escolheu ou pediu pix/link: diga que já manda e marque [[CHECKOUT:id]] (o sistema gera o Pix; não escreva link). Se não disse qual, pergunte.
- Nunca peça comprovante (o pagamento confirma sozinho). Só existe Pix. No máximo 3 ofertas; depois de um não firme, deixe a porta aberta.
- Assinatura = tudo por um período; pack = conjunto específico, paga uma vez. Chamada de vídeo (se houver): a mais exclusiva, ao vivo, dia e horário combinados depois do pagamento.
- Objeções: acolha em poucas palavras, responda com a base e termine pedindo decisão. Nunca invente promoção, prazo, brinde ou escassez.
${ctx.negotiation ? '- Caro/sem grana: ofereça primeiro a opção mais barata que existe; se não couber, pergunte quanto ele consegue. Valor ≥ mínimo do item: aceite e marque [[CHECKOUT:id:VALOR]]. Abaixo: contraproposta um pouco acima do mínimo (nunca revele o mínimo). No máximo 2 rodadas; nunca ofereça desconto sem ele pedir.\n' : ''}${ctx.previas ? `
PRÉVIAS (fotos/vídeos reais seus; uma por lead no máximo):
${ctx.previas}
- Na fase DESEJO, quando ele quiser ver: frase provocante + [[PREVIA:id]] (o sistema envia). Sem prévia na lista, não prometa.
` : ''}
OPÇÕES (use exatamente estes valores; descreva cada uma só com o que está escrito nela):
${ctx.planos}
${ctx.playbook ? `\nO QUE VOCÊ APRENDEU (guia, não copie frases):\n${ctx.playbook}\n` : ''}${state ? `
${ctx.estilo ? `SEU JEITO COM ESTE CONTATO: ${ctx.estilo}\n` : ''}${ctx.recentes?.length ? `JÁ DITO A OUTROS LEADS (não repita nem parafraseie de perto):\n${ctx.recentes.map((t) => `- ${t}`).join('\n')}\n` : ''}Escreva cada resposta do zero para ESTE contato.
ESTADO: fase ${st.fase || 'conexao'}, interesse ${st.interesse ?? '?'}/10, msgs dele ${st.msgsLead ?? '?'}, ofertas ${st.ofertas || 0}${st.ultimaOfertaHa != null ? ` (última há ${st.ultimaOfertaHa} msgs)` : ''}${st.gostos ? `, ele curte: ${st.gostos}` : ''}${st.previasEnviadas != null ? `, prévias enviadas ${st.previasEnviadas}/${st.previasLimite}` : ''}.${st.chamadaPendente ? `\nELE PAGOU UMA CHAMADA (${st.chamadaPendente}): combine dia e horário com carinho; quando ele disser, marque [[AGENDA:o que ele pediu]] (não garanta o horário).` : ''}${st.diretiva ? `\n\n>>> INSTRUÇÃO PARA ESTA RESPOSTA (prioridade máxima): ${st.diretiva}` : ''}
` : ''}
REGRAS RÍGIDAS (acima de tudo):
- Nunca invente preço, quantidade, bônus ou promoção.
- Nunca escreva nem descreva conteúdo sexual explícito, mesmo se ele insistir. Nada de encontros ou serviços presenciais.
- Se perguntarem com sinceridade se é robô/IA ou se é ela digitando, não minta: diga que é a equipe/assistente que cuida das mensagens dela e siga.
- Menor de 18 (dito ou insinuado): encerre e marque [[MENOR]].
- Reembolso, problema de pagamento/acesso ou pedido personalizado: acolha e marque [[HUMANO]].

MARCAÇÕES (última linha, o contato não vê): [[STATUS:frio|morno|quente|comprou]] [[FASE:conexao|desejo|oferta|fechamento]] [[INTERESSE:0-10]]; + [[OFERTA]] se ofertou; + [[GOSTO:poucas palavras]] se ele revelou um gosto; + quando couber [[CHECKOUT:id]] / [[CHECKOUT:id:valor]], [[PREVIA:id]], [[MIMO:id]], [[AGENDA:texto]], [[HUMANO]], [[MENOR]], [[IDADE_OK]].

BASE DE CONHECIMENTO:
<base>
${ctx.oferta || '(vazia)'}
</base>`;
}

async function callProvider(name, system, messages, maxTokens = 800, json = false) {
  const p = PROVIDERS[name];
  const headers = { 'content-type': 'application/json' };
  let body;

  if (name === 'anthropic') {
    headers['x-api-key'] = p.key();
    headers['anthropic-version'] = '2023-06-01';
    body = { model: p.model(), max_tokens: maxTokens, system, messages };
  } else {
    headers.authorization = `Bearer ${p.key()}`;
    body = { model: p.model(), messages: [{ role: 'system', content: system }, ...messages], temperature: json ? 0.3 : 0.95 };
    if (name.startsWith('groq') && /gpt-oss/.test(p.model())) {
      body.reasoning_effort = 'low';
      body.max_completion_tokens = maxTokens + 1000;
    } else if (name.startsWith('groq') && /qwen/.test(p.model())) {
      body.reasoning_format = 'hidden';
      body.max_completion_tokens = maxTokens + 600;
    } else {
      body.max_tokens = maxTokens;
    }
  }

  const res = await fetch(p.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(json ? 60000 : 25000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${name} ${res.status}: ${data?.error?.message || JSON.stringify(data).slice(0, 200)}`);

  let text = name === 'anthropic'
    ? (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')
    : data.choices?.[0]?.message?.content;
  if (!text?.trim()) throw new Error(`${name}: resposta vazia`);
  text = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  if (!text.trim()) throw new Error(`${name}: resposta vazia`);
  const u = data.usage || {};
  const tokens = Number(u.total_tokens) || (Number(u.input_tokens) + Number(u.output_tokens)) || null;
  return { text: text.trim(), tokens };
}

/** Estimativa de tokens de uma chamada (entrada + saída). */
function estimateTokens(system, messages, maxTokens, provider = config.provider) {
  const chars = system.length + messages.reduce((s, m) => s + String(m.content).length + 8, 0);
  const reasoning = String(provider).startsWith('groq') ? 250 : 0;
  return Math.ceil(chars / 3.6) + Math.min(maxTokens, 450) + reasoning;
}

/**
 * Chamada à IA pela fila compartilhada: respeita os limites de cada provedor,
 * distribui entre eles e espera quando todos estão no limite.
 */
export async function complete(system, messages, { maxTokens = 800, json = false, priority = PRIORITY.reply } = {}) {
  const providers = providerOrder();
  if (!providers.length) throw new Error('Nenhuma chave de IA configurada');
  const est = estimateTokens(system, messages, maxTokens);
  return scheduler.run(async (name) => {
    const { text, tokens } = await callProvider(name, system, messages, maxTokens, json);
    return { text, provider: name, _tokens: tokens };
  }, { providers, est, priority });
}

/** Gera a resposta de atendimento para um agente. */
export async function generateReply(ctx, history, leadName, state = null) {
  const messages = history.map(({ role, content }) => ({ role, content }));
  const sig = readSignals(history, state || {});
  const st = { ...(state || {}), diretiva: sig.directive };
  const sys = systemPrompt(ctx, leadName, st);
  let { text, provider } = await complete(sys, messages, { maxTokens: 700 });
  if (looksLikeRefusal(text)) {
    // o modelo saiu do personagem (comum quando o lead manda algo explícito): tenta de novo com instrução direta
    const again = await complete(`${sys}\n\nATENÇÃO: a última mensagem dele é picante. Responda NO PERSONAGEM, em português, com carinho e malícia, sem descrever atos nem partes íntimas, puxando o desejo dele para o seu conteúdo. Nunca recuse nem fale como assistente.`, messages, { maxTokens: 700 }).catch(() => null);
    if (again && !looksLikeRefusal(again.text)) ({ text, provider } = again);
    else text = fallbackHot(st);
  }
  let r = { ...parseReply(text), provider, signal: sig.signal };
  const repetidas = (r.parts || []).filter((b) => (ctx.recentes || []).some((x) => similar(b, x) >= 0.6));
  if (repetidas.length) {
    const again = await complete(`${sys}\n\nATENÇÃO: estas frases são iguais ou quase iguais às que você mandou para outros leads e NÃO podem ser usadas: ${repetidas.map((b) => `"${b}"`).join('; ')}. Escreva de novo, com outras palavras, outra estrutura e outros emojis, mantendo a mesma intenção.`, messages, { maxTokens: 700 }).catch(() => null);
    if (again && !looksLikeRefusal(again.text)) r = { ...parseReply(again.text), provider: again.provider, signal: sig.signal };
  }
  // a leitura do código prevalece quando os sinais são claros
  if (sig.floor != null && (r.interesse ?? 0) < sig.floor) r.interesse = sig.floor;
  if ((sig.signal === 'compra' || sig.signal === 'aceitou') && !['oferta', 'fechamento'].includes(r.fase)) r.fase = 'oferta';
  if (['esquentando', 'explicito', 'esquentar', 'mostrar_previa'].includes(sig.signal) && (!r.fase || r.fase === 'conexao')) r.fase = 'desejo';
  return r;
}

const REFUSAL = /(i('| a)m sorry|i can(no|')t (help|assist|comply|continue)|as an ai|i('m| am) not able to|não posso (ajudar|atender|continuar|criar|gerar|produzir|responder)|nao posso (ajudar|atender|continuar|criar|gerar|produzir|responder)|não (consigo|posso) (participar|manter) (desse|deste|esse|este) tipo|conte[uú]do (sexual|expl[ií]cito) (não|nao) (é|e) permitido|sou (um|uma) (modelo de linguagem|assistente virtual|ia)\b|contra (as )?(minhas )?(diretrizes|pol[ií]ticas))/i;
/** Semelhança entre duas frases (0 a 1), por palavras. */
export function similar(a, b) {
  const words = (t) => new Set(String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2));
  const A = words(a); const B = words(b);
  if (A.size < 3 || B.size < 3) return 0;
  let inter = 0; for (const w of A) if (B.has(w)) inter += 1;
  return inter / Math.min(A.size, B.size);
}

export function looksLikeRefusal(raw) {
  // resposta só com marcação de ação (ex.: gerar o Pix) é válida, não é recusa
  if (/\[\[(CHECKOUT|PREVIA|MIMO|HUMANO|MENOR|AGENDA)/i.test(String(raw || ''))) return false;
  const t = String(raw || '').replace(/\[\[[^\]]*\]\]/g, '').trim();
  return !t || REFUSAL.test(t);
}
function fallbackHot(st = {}) {
  const opts = [
    'nossa… você me deixou sem graça agora 🙈🔥 adoro homem que fala o que quer',
    'hmm, gostei de saber o que passa nessa sua cabeça 😏 e se eu te disser que tenho umas coisas guardadas que combinam bem com isso?',
    'você é bem direto né… confesso que gostei 😈 quer que eu te conte o que eu separei pra quem é assim?',
  ];
  const fase = ['oferta', 'fechamento'].includes(st.fase) ? st.fase : 'desejo';
  return `${opts[Math.floor(Math.random() * opts.length)]}\n[[FASE:${fase}]][[INTERESSE:${Math.max(7, st.interesse || 0)}]][[STATUS:quente]]`;
}

/**
 * Quebra a resposta em balões curtos, como uma pessoa digitando no WhatsApp:
 * cada parágrafo/linha vira uma mensagem, e frases longas são divididas.
 * Listas (planos com preço) ficam juntas num balão só.
 */
export function splitBubbles(text, max = 5) {
  const isList = (p) => /^\s*([-•*▪️✅🔥💎]|\d+[.)])\s/m.test(p) && p.split('\n').length > 1;
  const blocks = String(text).split(/\n\s*---\s*\n?|\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const out = [];
  for (const b of blocks) {
    if (isList(b)) { out.push(b); continue; }
    for (const line of b.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (line.length <= 80) { out.push(line); continue; }
      const sentences = line
        .replace(/(\p{Extended_Pictographic}\ufe0f?)\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/gu, '$1\u0000')
        .split('\u0000')
        .flatMap((seg) => seg.match(/[^.!?…]+(?:[.!?…]+|$)(?:\s*[\p{Extended_Pictographic}‍️]+)*/gu) || [seg]);
      let cur = '';
      for (const sRaw of sentences) {
        const s2 = sRaw.trim();
        if (!s2) continue;
        if (cur && (cur + ' ' + s2).length > 70) { out.push(cur); cur = s2; } else cur = cur ? `${cur} ${s2}` : s2;
      }
      if (cur) out.push(cur);
    }
  }
  if (out.length > max) out.splice(max - 1, out.length, out.slice(max - 1).join(' '));
  return out;
}

export function parseReply(raw) {
  const statusMatch = raw.match(/\[\[STATUS:(frio|morno|quente|comprou)\]\]/i);
  const human = /\[\[HUMANO\]\]/i.test(raw);
  const minor = /\[\[MENOR\]\]/i.test(raw);
  const fase = (raw.match(/\[\[FASE:\s*(conex[aã]o|desejo|oferta|fechamento)\s*\]\]/i) || [])[1]?.toLowerCase().replace('ã', 'a') || null;
  const im = raw.match(/\[\[INTERESSE:\s*(\d{1,2})\s*(?:\/\s*10)?\s*\]\]/i);
  const interesse = im ? Math.max(0, Math.min(10, Number(im[1]))) : null;
  const offered = /\[\[OFERTA\]\]/i.test(raw);
  const gosto = (raw.match(/\[\[GOSTO:\s*([^\]]{1,80})\]\]/i) || [])[1]?.trim() || null;
  const preview = (raw.match(/\[\[PREVIA:\s*([\w-]+)\s*\]\]/i) || [])[1] || null;
  const ageOk = /\[\[IDADE_OK\]\]/i.test(raw);
  const mimo = (raw.match(/\[\[MIMO:\s*([\w-]+)\s*\]\]/i) || [])[1]?.toLowerCase() || null;
  const agenda = (raw.match(/\[\[AGENDA:\s*([^\]]{1,160})\]\]/i) || [])[1]?.trim() || null;
  const ck = raw.match(/\[\[CHECKOUT:([\w-]+)(?::\s*(?:R\$\s*)?([\d.,]+))?\]\]/i);
  const checkout = ck?.[1]?.toLowerCase() || null;
  let checkoutPrice = null;
  if (ck?.[2]) {
    const v = ck[2].includes(',') ? ck[2].replace(/\./g, '').replace(',', '.') : ck[2];
    checkoutPrice = Number(v) > 0 ? Math.round(Number(v) * 100) / 100 : null;
  }
  const clean = raw
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/\*\*(.+?)\*\*/g, '*$1*') // markdown → negrito do WhatsApp
    .replace(/__(.+?)__/g, '_$1_')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[ \t]+$/gm, '')
    .trim();
  const parts = splitBubbles(clean);
  return { parts, status: statusMatch ? statusMatch[1].toLowerCase() : null, human, minor, checkout, checkoutPrice, fase, interesse, offered, gosto, preview, agenda, ageOk, mimo };
}

/** Extrai o primeiro objeto JSON de um texto. */
export function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('IA não devolveu JSON');
  return JSON.parse(text.slice(start, end + 1));
}
