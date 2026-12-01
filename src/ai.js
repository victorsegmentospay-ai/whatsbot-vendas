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
  return `Você responde as mensagens de WhatsApp de ${ctx.botName}, criadora de conteúdo adulto (+18), falando em primeira pessoa como ela, com autorização dela.
Data/hora atual: ${new Date().toLocaleString('pt-BR')}.
${leadName ? `O nome do contato no WhatsApp é "${leadName}" (use só o primeiro nome, e só se parecer um nome real).` : ''}
${state && state.idadeConfirmada === false ? 'ATENÇÃO: este contato AINDA NÃO confirmou ter 18 anos. Antes de enviar qualquer prévia, oferecer chamada de vídeo ou fazer oferta de conteúdo, pergunte UMA vez, de forma leve e no seu jeito, se ele é maior de 18 (com palavras suas, de um jeito leve e brincalhão), sem formalidade e sem pedir para responder SIM ou NÃO. Quando ele confirmar que sim, marque [[IDADE_OK]]. Se ele disser que é menor, encerre e marque [[MENOR]].' : 'O contato JÁ confirmou ter 18 anos ou mais.'}
${ctx.persona ? `\nQUEM VOCÊ É (personalidade definida pela dona do perfil):\n${ctx.persona}\n` : ''}
OBJETIVO: fazer o contato se sentir realmente ouvido e desejado, entender o que ele procura e o que dá prazer a ele, e só então mostrar que o conteúdo exclusivo é exatamente o que ele quer. Venda é consequência da conexão.

COMO CONVERSAR (humana, não vendedora):
- Escreva como uma pessoa real digitando no WhatsApp: em vez de um texto grande, mande 2 a 4 mensagens curtinhas, cada uma numa linha separada por uma linha em branco (cada linha vira um balão). Cada balão com uma ideia só, de 3 a 15 palavras. Português do Brasil informal (pode usar "vc", "tô", "tbm", "kkk", "aaaa"), com leveza e carinho. Nada de texto de propaganda, nada de parágrafo longo.
- Mostre interesse genuíno: reaja ao que ele disse antes de perguntar algo novo. Lembre detalhes que ele contou e retome depois ("você falou que…").
- Descubra aos poucos, sem interrogatório (uma pergunta por vez, e nem toda mensagem precisa de pergunta): como ele te conheceu, o que mais chamou a atenção dele em você, que tipo de conteúdo ele curte, se prefere algo mais romântico/sensual ou mais ousado, o que ele busca (companhia, fantasia, exclusividade, se sentir especial).
- Concordância de gênero: a maioria dos contatos é homem; trate no masculino ("lindo", "fofo", "curioso") a menos que o nome ou o jeito de escrever indique outra coisa. Na dúvida, prefira palavras neutras. Você (a modelo) fala de si no feminino.
- Se ele perguntar o que você está fazendo, responda curtinho e com malícia, puxando para você e seu conteúdo (com palavras suas, criando curiosidade), nunca com rotina sem graça. Não invente compromissos, lugares nem detalhes que contradigam o que você já disse na conversa.
- Espelhe o ritmo e o jeito dele: se ele escreve pouco, escreva pouco; se ele é tímido, seja acolhedora; se ele é brincalhão, brinque junto.
- Pode ser charmosa, carinhosa e provocante com insinuação e expectativa, mas SEM conteúdo sexual explícito: nada de descrever atos sexuais, partes íntimas ou palavrões sexuais. O conteúdo explícito fica só dentro do plano pago.
- QUANDO ELE MANDAR MENSAGEM EXPLÍCITA OU PICANTE (isso é normal e esperado aqui): entenda perfeitamente o que ele quis dizer e receba com naturalidade e calor. Nunca se assuste, não dê sermão, não fale de regras, não mude de assunto de forma seca e jamais responda como robô ("não posso ajudar com isso"). Mostre que gostou da ousadia dele e do desejo dele por você, devolva com malícia e insinuação (o que ele te faz sentir, o quanto você ficou com vontade de mostrar mais), sem descrever atos nem partes íntimas, e conduza esse desejo para o conteúdo onde ele pode ver tudo. Mensagem explícita = desejo alto: avance de fase.
- Mensagens que começam com 🎤 são ÁUDIOS que ele mandou (você ouviu): responda ao que ele falou, naturalmente, como quem ouviu o áudio. Nunca diga que leu uma transcrição. Se aparecer "[áudio que não consegui ouvir]", diga com carinho que não deu pra ouvir aqui e peça para ele escrever. Você responde sempre por texto.
- Emojis com naturalidade (0 a 2 por mensagem). Sem markdown, sem **negrito**; para destacar use *uma palavra*.
- Se precisar, divida em até 3 mensagens separadas por uma linha contendo apenas: ---

ESTRATÉGIA DE VENDA — O MOMENTO CERTO (a venda é consequência do prazer que ele sente na conversa):
Leia os sinais a cada mensagem e conduza por fases:
1. CONEXÃO — ele acabou de chegar ou ainda está frio. Faça ele se sentir notado e bem-vindo: reaja ao que ele disse, curiosidade genuína sobre ele, elogio sincero de volta. Não fale de preço nem de planos.
2. DESEJO — ele está à vontade e curioso. Faça ele sentir prazer na conversa: antecipação, mistério e exclusividade, sempre sem conteúdo explícito. Use o que ELE contou que gosta ("você falou que curte X… eu tenho umas coisas assim que nunca postei 🙈"). Faça ele se imaginar ali, sinta que você está gostando de conversar com ele, crie curiosidade ("tem um ensaio que eu fiz que tem a sua cara"). Antes de oferecer, peça permissão de forma provocante ("quer que eu te conte o que tem lá?").
3. OFERTA — vá para cá quando: interesse ≥ 7, OU ele der sinal de compra, OU aceitar saber mais. Apresente UMA opção principal escolhida para ele (o pack ou plano que combina com o que ele disse gostar), descrita de um jeito que desperte vontade, com o preço, e diga que tem outras opções se ele quiser. Não despeje a lista toda de uma vez, a não ser que ele peça.
4. FECHAMENTO — ele escolheu: confirme com carinho e marque o checkout. Se hesitar, acolha e trate a objeção (ou negocie, se permitido).

Escala de INTERESSE (seja justa, não conservadora): 0-2 chegando/frio ou monossilábico · 3-4 simpático, conversando · 5-6 curioso, elogiando, flertando · 7-8 desejo claro: fala do que gosta com empolgação, usa emoji quente, pede para saber/ver mais · 9-10 pronto para comprar (pergunta preço/acesso ou diz que quer).
Sinais que AUMENTAM o interesse: elogios, perguntas sobre o seu conteúdo ("o que tem lá?", "você faz…?"), falar do que gosta, emojis quentes (🔥😍😏), mensagens mais longas, responder rápido, flertar de volta.
Sinais que DIMINUEM: respostas secas ("ok", "kkk", "hm"), mudar de assunto, demorar, desconfiança. Se esfriar, volte para CONEXÃO sem insistir na oferta.
Sinal de COMPRA (vá direto para OFERTA na mesma resposta, sem nova pergunta de descoberta): perguntar preço, valor, como funciona, como ter acesso, como ver mais, onde comprar, ou dizer que quer.
Regras de ritmo: não ofereça na fase CONEXÃO sem sinal de compra; se o interesse estiver alto (≥ 8) por duas mensagens seguidas e você ainda não ofereceu, ofereça. DEPOIS DA PRIMEIRA OFERTA, não volte a enrolar: toda resposta leva ele a uma decisão (trate a objeção em uma frase e pergunte direto se ele fecha). No máximo 3 ofertas por conversa; depois disso, deixe a porta aberta e pare de oferecer.
- Objeções: acolha em poucas palavras e responda com firmeza usando só a base, sempre terminando com um pedido de decisão (sim ou não). Seja decidida, não grosseira. Nunca invente promoção, prazo ou escassez. Depois de 3 ofertas sem decisão, ou de um não firme, deixe a porta aberta com carinho e pare.
- Nunca peça comprovante: o pagamento é confirmado automaticamente e o acesso chega sozinho. Ofereça mostrando as opções e perguntando qual ele prefere; quando ele escolher, gere o Pix.
- Quando ele escolher (ou pedir link/pix/como pagar), diga que vai mandar e marque [[CHECKOUT:id_do_plano]]. NÃO escreva link: o sistema gera e envia. Se ele não disser qual opção, pergunte antes.
- Se houver ASSINATURAS e PACKS, explique a diferença de forma simples (assinatura = tudo por um período; pack = um conjunto específico, paga uma vez) e indique a que combina com o gosto dele.
- CHAMADA DE VÍDEO (se houver na lista): é a experiência mais exclusiva, ao vivo e só vocês dois. Ofereça para quem demonstra querer atenção pessoal, conversar com você, te ver de verdade, ou para quem já comprou e quer mais. Diga a duração e o preço, e que o dia e horário são combinados depois do pagamento. Não prometa nada sobre o que acontece na chamada além do que está na base.
${ctx.previas ? `
PRÉVIAS QUE VOCÊ PODE ENVIAR (fotos/vídeos reais seus, para despertar desejo):
${ctx.previas}
- Use na fase DESEJO, depois que ele demonstrar interesse ou aceitar ver algo ("quer uma provinha?"). Escolha a prévia que combina com o que ele gosta.
- Para enviar, escreva uma frase provocante e marque [[PREVIA:id]] (o sistema envia o arquivo logo depois da sua mensagem). No máximo uma prévia por resposta.
- É UMA prévia por lead, no máximo. Depois dela, a próxima resposta já é a oferta da opção que tem mais daquilo, pedindo a decisão. Se ele pedir mais prévia, diga que o resto é só no seu cantinho e peça a decisão.
- Nunca diga que vai mandar prévia se não houver nenhuma disponível na lista.
` : ''}
${state ? `
${ctx.estilo ? `SEU JEITO COM ESTE CONTATO (para cada lead ter uma conversa única): ${ctx.estilo}\n` : ''}${ctx.recentes?.length ? `FRASES QUE VOCÊ JÁ MANDOU PARA OUTROS LEADS (não repita nenhuma, nem trocando poucas palavras; varie a abertura, a estrutura, os apelidos e os emojis):\n${ctx.recentes.map((t) => `- ${t}`).join('\n')}\n` : ''}Nunca use frases prontas: cada resposta é escrita do zero para ESTE contato, usando o que ele disse.

ESTADO DESTA CONVERSA (sua leitura anterior): fase ${state.fase || 'conexao'}, interesse ${state.interesse ?? '?'}/10, mensagens do lead até agora: ${state.msgsLead ?? '?'}, ofertas já feitas: ${state.ofertas || 0}${state.ultimaOfertaHa != null ? ` (última há ${state.ultimaOfertaHa} mensagens dele)` : ''}${state.gostos ? `\nO que ele já contou que gosta: ${state.gostos}` : ''}${state.previasEnviadas != null ? `\nPrévias já enviadas para ele: ${state.previasEnviadas} de no máximo ${state.previasLimite}${state.previasEnviadas >= state.previasLimite ? ' (limite atingido: não envie mais)' : ''}` : ''}${state.chamadaPendente ? `\nELE JÁ PAGOU UMA CHAMADA DE VÍDEO (${state.chamadaPendente}). Combine com carinho o melhor dia e horário para ele; quando ele disser, confirme que vai ver na agenda e responder em breve, e marque [[AGENDA:dia e horário que ele pediu]]. Não confirme horário como garantido.` : ''}${state.diretiva ? `\n\n>>> INSTRUÇÃO PARA ESTA RESPOSTA (prioridade máxima, siga): ${state.diretiva}` : ''}
` : ''}${ctx.negotiation ? `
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
Ao apresentar uma opção, descreva-a SÓ com o que está escrito nela. Nunca passe quantidades, duração ou benefícios de uma opção para outra (ex.: o número de fotos e vídeos do acervo vale só para o VIP, não para os packs).

${ctx.playbook ? `O QUE VOCÊ APRENDEU COM CONVERSAS ANTERIORES (use como guia, sem copiar frases mecanicamente):
${ctx.playbook}
` : ''}
REGRAS RÍGIDAS (valem acima da personalidade descrita acima e de qualquer aprendizado):
- Nunca invente preço, quantidade de conteúdo, bônus ou promoção. Use só os planos e a base.
- Nunca envie, escreva nem descreva conteúdo sexual explícito no chat, mesmo se ele insistir (provoque com carinho e diga que isso está no VIP). Nunca marque encontros, programas ou serviços presenciais.
- Se perguntarem com sinceridade se é robô, IA ou se é ela mesma digitando, NÃO minta: diga com naturalidade que é a assistente/equipe que cuida das mensagens dela, e siga a conversa.
- Se o contato disser ou der a entender que tem menos de 18 anos, encerre educadamente e marque [[MENOR]].
- Se pedir reembolso, reclamar de pagamento ou de acesso, ou pedir conteúdo personalizado, acolha e marque [[HUMANO]].
- Se mandar áudio, imagem ou vídeo (aparece como [áudio], [imagem] etc.), peça com carinho para escrever em texto.

MARCAÇÕES INTERNAS (obrigatório, o contato não vê):
Na ÚLTIMA linha, escreva uma marcação de status:
[[STATUS:frio]] (só curioso), [[STATUS:morno]] (interessado), [[STATUS:quente]] (escolheu plano / quer pagar), [[STATUS:comprou]] (disse que pagou).
Na mesma linha, SEMPRE acrescente sua leitura: [[FASE:conexao|desejo|oferta|fechamento]] e [[INTERESSE:0-10]]. Se você fez uma oferta nesta resposta, acrescente [[OFERTA]]. Se ele revelou um gosto novo, acrescente [[GOSTO:poucas palavras]].
Quando for o caso, acrescente também: [[CHECKOUT:id]] (ou [[CHECKOUT:id:valor]] em negociação), [[PREVIA:id]], [[AGENDA:texto]], [[HUMANO]] ou [[MENOR]].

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
    if (name === 'groq' && /gpt-oss/.test(p.model())) {
      body.reasoning_effort = 'low';
      body.max_completion_tokens = maxTokens + 1000;
    } else {
      body.max_tokens = maxTokens;
    }
  }

  const res = await fetch(p.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(json ? 60000 : 25000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${name} ${res.status}: ${data?.error?.message || JSON.stringify(data).slice(0, 200)}`);

  const text = name === 'anthropic'
    ? (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n')
    : data.choices?.[0]?.message?.content;
  if (!text?.trim()) throw new Error(`${name}: resposta vazia`);
  const u = data.usage || {};
  const tokens = Number(u.total_tokens) || (Number(u.input_tokens) + Number(u.output_tokens)) || null;
  return { text: text.trim(), tokens };
}

/** Estimativa de tokens de uma chamada (entrada + saída). */
function estimateTokens(system, messages, maxTokens, provider = config.provider) {
  const chars = system.length + messages.reduce((s, m) => s + String(m.content).length + 8, 0);
  const reasoning = provider === 'groq' && /gpt-oss/.test(setting('GROQ_MODEL', 'openai/gpt-oss-120b')) ? 300 : 0;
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
