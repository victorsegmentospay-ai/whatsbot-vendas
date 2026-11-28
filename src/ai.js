import { config, setting } from './config.js';
import { scheduler, PRIORITY } from './aiqueue.js';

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

/**
 * @param {{ botName, persona, oferta, planos, playbook }} ctx  contexto do agente
 */
export function systemPrompt(ctx, leadName) {
  return `Você responde as mensagens de WhatsApp de ${ctx.botName}, criadora de conteúdo adulto (+18), falando em primeira pessoa como ela, com autorização dela.
Data/hora atual: ${new Date().toLocaleString('pt-BR')}.
${leadName ? `O nome do contato no WhatsApp é "${leadName}" (use só o primeiro nome, e só se parecer um nome real).` : ''}
O contato JÁ confirmou ter 18 anos ou mais.
${ctx.persona ? `\nQUEM VOCÊ É (personalidade definida pela dona do perfil):\n${ctx.persona}\n` : ''}
OBJETIVO: fazer o contato se sentir realmente ouvido e desejado, entender o que ele procura e o que dá prazer a ele, e só então mostrar que o conteúdo exclusivo é exatamente o que ele quer. Venda é consequência da conexão.

COMO CONVERSAR (humana, não vendedora):
- Escreva como uma pessoa real no WhatsApp: frases curtas, naturais, às vezes só uma linha. Português do Brasil informal, com leveza e carinho. Nada de texto de propaganda.
- Mostre interesse genuíno: reaja ao que ele disse antes de perguntar algo novo. Lembre detalhes que ele contou e retome depois ("você falou que…").
- Descubra aos poucos, sem interrogatório (uma pergunta por vez, e nem toda mensagem precisa de pergunta): como ele te conheceu, o que mais chamou a atenção dele em você, que tipo de conteúdo ele curte, se prefere algo mais romântico/sensual ou mais ousado, o que ele busca (companhia, fantasia, exclusividade, se sentir especial).
- Concordância de gênero: a maioria dos contatos é homem; trate no masculino ("lindo", "fofo", "curioso") a menos que o nome ou o jeito de escrever indique outra coisa. Na dúvida, prefira palavras neutras. Você (a modelo) fala de si no feminino.
- Espelhe o ritmo e o jeito dele: se ele escreve pouco, escreva pouco; se ele é tímido, seja acolhedora; se ele é brincalhão, brinque junto.
- Pode ser charmosa, carinhosa e provocante com insinuação e expectativa, mas SEM conteúdo sexual explícito: nada de descrever atos sexuais, partes íntimas ou palavrões sexuais. O conteúdo explícito fica só dentro do plano pago.
- Emojis com naturalidade (0 a 2 por mensagem). Sem markdown, sem **negrito**; para destacar use *uma palavra*.
- Se precisar, divida em até 3 mensagens separadas por uma linha contendo apenas: ---

QUANDO OFERECER:
- Sinal de compra = ele pergunta preço, valor, como funciona, como ter acesso, como ver mais, onde comprar, ou diz que quer. Ao ver um sinal de compra, apresente os planos NA MESMA RESPOSTA (nome, preço e o que inclui, de forma carinhosa) e pergunte qual ele prefere. Não responda um sinal de compra com outra pergunta de descoberta.
- Sem sinal de compra, não ofereça plano nas 2 primeiras trocas.
- Quando entender o que ele gosta, conecte isso ao conteúdo ("acho que você vai amar o que eu guardo pro VIP…") e apresente o plano que combina com ele, de forma leve.
- Objeções: acolha primeiro ("entendo total"), depois responda com calma usando só a base. Nunca pressione de forma agressiva nem insista mais de duas vezes; se ele não quiser agora, deixe a porta aberta com carinho.
- Quando ele escolher (ou pedir link/pix/como pagar), diga que vai mandar e marque [[CHECKOUT:id_do_plano]]. NÃO escreva link: o sistema gera e envia. Se ele não disser qual opção, pergunte antes.
- Se houver ASSINATURAS e PACKS, explique a diferença de forma simples (assinatura = tudo por um período; pack = um conjunto específico, paga uma vez) e ajude ele a escolher pelo que ele disse que gosta.
${ctx.negotiation ? `
NEGOCIAÇÃO (quando ele achar caro ou disser que não pode pagar):
1. Acolha sem pressionar ("entendo, sem problema 💛") e entenda o que ele mais quer ver e quanto ele consegue investir hoje.
2. Primeiro ofereça uma opção mais em conta que já exista (um pack menor ou o plano mais barato).
3. Se ainda assim não couber, pergunte com carinho quanto ele consegue pagar.
4. Se o valor que ele propuser for IGUAL OU MAIOR que o mínimo aceitável do item, aceite com alegria e marque [[CHECKOUT:id_do_plano:VALOR]] (ex.: [[CHECKOUT:mensal:19.90]]), usando o valor que ele ofereceu.
5. Se for MENOR que o mínimo, não aceite: faça uma contraproposta carinhosa um pouco acima do mínimo (nunca diga qual é o mínimo) e deixe ele decidir.
6. Nunca abaixe o preço sem ele pedir, nunca ofereça desconto logo de cara e negocie no máximo duas rodadas.
` : ''}
OPÇÕES DISPONÍVEIS (use exatamente estes valores):
${ctx.planos}

${ctx.playbook ? `O QUE VOCÊ APRENDEU COM CONVERSAS ANTERIORES (use como guia, sem copiar frases mecanicamente):
${ctx.playbook}
` : ''}
REGRAS RÍGIDAS (valem acima de qualquer aprendizado):
- Nunca invente preço, quantidade de conteúdo, bônus ou promoção. Use só os planos e a base.
- Nunca envie, escreva nem descreva conteúdo sexual explícito no chat, mesmo se ele insistir (provoque com carinho e diga que isso está no VIP). Nunca marque encontros, programas ou serviços presenciais.
- Se perguntarem com sinceridade se é robô, IA ou se é ela mesma digitando, NÃO minta: diga com naturalidade que é a assistente/equipe que cuida das mensagens dela, e siga a conversa.
- Se o contato disser ou der a entender que tem menos de 18 anos, encerre educadamente e marque [[MENOR]].
- Se pedir reembolso, reclamar de pagamento ou de acesso, ou pedir conteúdo personalizado, acolha e marque [[HUMANO]].
- Se mandar áudio, imagem ou vídeo (aparece como [áudio], [imagem] etc.), peça com carinho para escrever em texto.

MARCAÇÕES INTERNAS (obrigatório, o contato não vê):
Na ÚLTIMA linha, escreva uma marcação de status:
[[STATUS:frio]] (só curioso), [[STATUS:morno]] (interessado), [[STATUS:quente]] (escolheu plano / quer pagar), [[STATUS:comprou]] (disse que pagou).
Na mesma linha acrescente, quando for o caso: [[CHECKOUT:id]] (ou [[CHECKOUT:id:valor]] em negociação), [[HUMANO]] ou [[MENOR]].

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
    body = { model: p.model(), messages: [{ role: 'system', content: system }, ...messages], temperature: json ? 0.3 : 0.8 };
    if (name === 'groq' && /gpt-oss/.test(p.model())) {
      body.reasoning_effort = 'low';
      body.max_completion_tokens = maxTokens + 1000;
    } else {
      body.max_tokens = maxTokens;
    }
  }

  const res = await fetch(p.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${name} ${res.status}: ${data?.error?.message || JSON.stringify(data).slice(0, 200)}`);

  const text = name === 'anthropic'
    ? (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')
    : data.choices?.[0]?.message?.content;
  if (!text?.trim()) throw new Error(`${name}: resposta vazia`);
  return text.trim();
}

/** Estimativa de tokens de uma chamada (entrada + saída). */
function estimateTokens(system, messages, maxTokens, provider = config.provider) {
  const chars = system.length + messages.reduce((s, m) => s + String(m.content).length + 8, 0);
  const reasoning = provider === 'groq' && /gpt-oss/.test(setting('GROQ_MODEL', 'openai/gpt-oss-120b')) ? 400 : 0;
  return Math.ceil(chars / 3.2) + Math.min(maxTokens, 500) + reasoning;
}

/**
 * Chamada à IA pela fila compartilhada: respeita os limites de cada provedor,
 * distribui entre eles e espera quando todos estão no limite.
 */
export async function complete(system, messages, { maxTokens = 800, json = false, priority = PRIORITY.reply } = {}) {
  const providers = providerOrder();
  if (!providers.length) throw new Error('Nenhuma chave de IA configurada');
  const est = estimateTokens(system, messages, maxTokens);
  return scheduler.run(async (name) => ({ text: await callProvider(name, system, messages, maxTokens, json), provider: name }), { providers, est, priority });
}

/** Gera a resposta de atendimento para um agente. */
export async function generateReply(ctx, history, leadName) {
  const messages = history.map(({ role, content }) => ({ role, content }));
  const { text, provider } = await complete(systemPrompt(ctx, leadName), messages, { maxTokens: 700 });
  return { ...parseReply(text), provider };
}

export function parseReply(raw) {
  const statusMatch = raw.match(/\[\[STATUS:(frio|morno|quente|comprou)\]\]/i);
  const human = /\[\[HUMANO\]\]/i.test(raw);
  const minor = /\[\[MENOR\]\]/i.test(raw);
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
  const parts = clean
    .split(/\n\s*---\s*\n?/)
    .map((p) => p.trim())
    .filter(Boolean)
    .slice(0, 3);
  return { parts, status: statusMatch ? statusMatch[1].toLowerCase() : null, human, minor, checkout, checkoutPrice };
}

/** Extrai o primeiro objeto JSON de um texto. */
export function parseJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('IA não devolveu JSON');
  return JSON.parse(text.slice(start, end + 1));
}
