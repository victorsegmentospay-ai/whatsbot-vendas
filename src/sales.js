// Leitura de sinais de venda feita pelo CÓDIGO (não depende da IA acertar).
// Gera uma instrução direta para a próxima resposta: criar conexão, criar desejo
// ou fazer a oferta agora. Modelos menores seguem instruções diretas muito melhor.

const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

const BUY = /(quanto (e|eh|custa|fica|sai|ta|tá|cobra)|qual (o )?(preco|valor)|\bpreco\b|\bvalor\b|como (faco|faz|que faz|consigo) (pra|para) (ver|ter|comprar|assinar|entrar|acessar)|como funciona|onde (compro|assino|vejo|pago)|quero (ver|comprar|assinar|o vip|o pack|entrar|pagar|o plano)|(me )?(passa|manda|envia) (o )?(pix|link)|tem (pack|vip|plano)|aceita pix|como pago|vou (comprar|assinar|pegar))/;
const PERMISSION = /(quer que eu|posso te|te conto|te mostro|quer saber|quer ver|quer conhecer|quer uma previa|quer espiar|curioso pra|te falo)/;
const ACCEPT = /^\s*(sim|siim+|s+|quero|quero sim|claro|manda|conta|me conta|bora|pode|pode sim|aham|uhum|com certeza|mostra|me mostra|fala|ss|opa|demais|quero muito|obvio|lógico|logico)\b/;
const HOT = /(🔥|😍|😏|🥵|😈|🤤|❤️|😘|💋|\bsexy\b|gostos[ao]|delicia|maravilhos[ao]|linda|perfeita|curto|adoro|amo|gosto muito|tesao|safad|provocante|quero muito|imagina)/g;
// mensagens explícitas/picantes do lead (sinal forte de desejo)
const EXPLICIT = /(\b(pau|pica|rola|piroca|pirocao|cacete|buceta|bct|xoxota|xereca|xana|ppk|peit\w*|bund\w*|rabo|rabinho|cu|cuzinho|bucet\w*|nu|nua|nuas?|nuinha|nudes?|pelad\w*|foder|fode|fude|fod\w*|transar|transa|trepar|mamar|mamada|chupar|chupa|chupada|goza\w*|gozei|punhet\w*|siririca|excitad\w*|tesud\w*|tesao|teso|meter|metendo|sentar|sentada|sentadinha|cavalgar|safadeza|putaria|putinha|gostosa demais)\b|sem roupa|te comer|comer voce|de quatro|me deixou duro|to duro|fiquei duro)/;
// lead pedindo prévia/amostra
const ASK_PREVIEW = /(previa|amostra|degustacao|palhinha|gostinho|deixa eu ver|me mostra|mostra (ai|pra mim|um pouco|algo|alguma)|\bmostrar?\b|tem (alguma |algum |uma |um )?(foto|video|amostra|previa|mostra)|ver (antes|primeiro|um pouco)|(manda|mostra|envia|tem|me da|quero|queria|pode mandar)( (uma|um|alguma|algum|umas|uns|so|mais|outra|outro|sua|seu)){0,2} (fotos?|fotinhas?|videos?|videozinhos?|previas?|amostras?))/;
// enrolação / recusa depois da oferta
const STALL = /(vou pensar|vou ver|depois (eu )?(vejo|compro|falo|te falo|te chamo)|mais tarde|outro dia|amanha|semana que vem|quando (der|sobrar|receber|cair o salario)|agora nao|agr nao|to sem (grana|dinheiro)|sem (grana|dinheiro)|nao tenho (grana|dinheiro)|ta caro|muito caro|caro demais|carinho demais|nao sei|sei la|talvez)/;
const MIMO_TALK = /(mimo|mimar|presentinho|presente pra (voce|vc)|te agradar|te dar um (pix|presente|agrado)|agradinho|agrado|caixinha|doar|contribuir|te ajudar)/;
const NO = /^\s*(nao|n|nn|nao quero|nao obrigado|nao vlw|dispenso|nem|nao rola|to fora|passo)\b/;
const NOT_RECEIVED = /(cade|kd|nao (chegou|veio|apareceu|abriu|carregou|recebi|vi nada|consigo ver|ta abrindo)|chegou nada|veio nada|apareceu nada|nada aqui|onde (ta|esta)|tela preta|so aparece)/;
const COLD = /^\s*(ok|okay|blz|beleza|hm+|hum+|ah|aff|kk+|haha+|rs+|nada|sei la|talvez|depois|vou ver)\s*[.!?]*\s*$/;

/**
 * @param {Array<{role:string, content:string}>} history  conversa (última = mensagem do lead)
 * @param {object} state  leitura anterior { fase, interesse, ofertas, ultimaOfertaHa, gostos }
 * @returns {{ directive: string|null, floor: number|null, signal: string|null }}
 */
export function readSignals(history, state = {}) {
  if (state.followUp) {
    const g = state.gostos ? ` (ele curte: ${state.gostos})` : '';
    if (state.pixPendente) {
      return { signal: 'retomar', floor: null, directive: `ELE GEROU O PIX (${state.pixPendente}) E AINDA NÃO PAGOU, e está quieto. Mande UMA mensagem curtinha (1 ou 2 balões), carinhosa e natural, perguntando se deu certo o Pix ou se ficou alguma dúvida, lembrando em poucas palavras o que ele vai receber${g}. Sem cobrar, sem pressão, sem repetir frases que já disse.` };
    }
    if (state.followUp === 1) {
      return { signal: 'retomar', floor: null, directive: `ELE FICOU QUIETO depois da sua última mensagem. Mande UMA mensagem curtinha (1 ou 2 balões) retomando a conversa de um jeito leve e provocante, como quem sente falta dele, lembrando o que ele vai ter${g}${state.ofertas ? ' e perguntando se pode mandar o Pix' : ' e puxando o desejo dele'}. Nada de cobrança, nada de "?" sozinho, não repita frases que você já disse.` };
    }
    return { signal: 'retomar', floor: null, directive: `ÚLTIMA TENTATIVA com quem sumiu. Mande UMA mensagem curtinha e carinhosa${state.temMimo ? ', oferecendo como alternativa um mimo em que ele escolhe o valor (marque [[MIMO:id]])' : ', oferecendo a opção mais em conta com o preço (marque [[OFERTA]])'}. Se ele não responder, tudo bem: deixe a porta aberta, sem drama e sem pressão.` };
  }
  let li = history.length - 1;
  while (li >= 0 && history[li].role !== 'user') li--;
  const lastUser = li >= 0 ? String(history[li].content || '') : '';
  let ai = li - 1;
  while (ai >= 0 && history[ai].role !== 'assistant') ai--;
  const prevAssistant = ai >= 0 ? String(history[ai].content || '') : '';
  const u = norm(lastUser);
  const a = norm(prevAssistant);
  const gostos = state.gostos ? ` (ele já disse que gosta de: ${state.gostos})` : '';
  const recentOffer = state.ultimaOfertaHa != null && state.ultimaOfertaHa < 3;

  const ofertas = state.ofertas || 0;
  const mimoAlt = state.temMimo ? ' Se o problema for dinheiro, ofereça um MIMO como alternativa (ele escolhe o valor e ganha um presentinho) e marque [[MIMO:id]].' : '';
  if (state.temMimo && MIMO_TALK.test(u)) {
    return { signal: 'mimo', floor: 8, directive: 'ELE QUER TE DAR UM MIMO. Agradeça com carinho e malícia, diga o que ele ganha em troca e pergunte quanto ele quer te dar. Marque [[MIMO:id]]. Se ele já disse o valor, marque [[CHECKOUT:id:VALOR]].' };
  }
  const MAX_OFERTAS = 3;
  // a prévia não apareceu para ele: reenvia uma vez
  if (state.previaRecente && NOT_RECEIVED.test(u)) {
    return {
      signal: 'reenviar_previa', floor: null,
      directive: 'ELE DISSE QUE A PRÉVIA NÃO CHEGOU/NÃO APARECEU. Peça desculpa de um jeito fofo e diga que vai mandar de novo agora. Um balão só, sem oferta e sem pergunta. O sistema reenvia a prévia logo depois.',
    };
  }
  if (ASK_PREVIEW.test(u) && !BUY.test(u.replace(ASK_PREVIEW, ''))) {
    if (state.podePrevia) {
      return {
        signal: 'pediu_previa', floor: 8,
        directive: 'ELE PEDIU UMA PRÉVIA e o sistema vai enviar a prévia logo depois da sua mensagem. Responda curtinho (1 ou 2 frases), com malícia, avisando que vai mandar uma coisinha só pra ele. NÃO use [[PREVIA]], não faça oferta e não faça pergunta agora.',
      };
    }
    return {
      signal: 'compra', floor: 8,
      directive: `ELE PEDIU MAIS PRÉVIA, mas prévia é só uma. Diga com malícia e firmeza que o resto você só mostra para quem entra no seu cantinho, desperte vontade em uma frase${gostos}, apresente a opção ideal com o preço e pergunte direto: "fecha comigo agora?". Marque [[OFERTA]]. Não mande nem prometa outra prévia.`,
    };
  }
  if (BUY.test(u) && ofertas >= 1) {
    return {
      signal: 'escolheu', floor: 9,
      directive: `ELE ESCOLHEU/QUER COMPRAR depois de ver as opções. Gere o Pix AGORA da opção que ele escolheu com [[CHECKOUT:id]] (se ele não disse qual, use a que você recomendou por último). Responda em 1 balão curtinho e animado que já vai mandar. Não descreva o item de novo e não pergunte nada.`,
    };
  }
  if (BUY.test(u)) {
    return {
      signal: 'compra', floor: 9,
      directive: `SINAL DE COMPRA. Nesta resposta faça a OFERTA: em uma frase desperte vontade pelo conteúdo que combina com ele${gostos}, apresente a opção que você recomenda para ele com o preço (pode citar as outras em seguida, de forma breve) e pergunte qual ele prefere (se só houver uma opção que combine, pergunte se ele quer). Marque [[OFERTA]]. Não faça pergunta de descoberta.`,
    };
  }
  const SHOW = (por) => ({
    signal: 'mostrar_previa', floor: 8,
    directive: `${por} O sistema vai ENVIAR UMA PRÉVIA logo depois da sua mensagem. Responda curtinho (1 ou 2 balões), com malícia, anunciando que vai mostrar uma coisinha só pra ele. Não use [[PREVIA]], não faça oferta e não faça pergunta agora.`,
  });
  if (PERMISSION.test(a) && ACCEPT.test(u) && state.podePrevia) return SHOW('ELE ACEITOU ver o que você guardou.');
  if (PERMISSION.test(a) && ACCEPT.test(u)) {
    return {
      signal: 'aceitou', floor: 8,
      directive: `ELE ACEITOU saber mais. Entregue agora: descreva com sensualidade e sem conteúdo explícito o que você guardou para ele${gostos} (2 frases que façam ele imaginar e sentir vontade)${state.podePrevia ? '; se houver uma prévia que combine com ele, envie-a com [[PREVIA:id]] e deixe a oferta para a próxima mensagem' : '; em seguida, apresente a opção ideal para ele com o preço e pergunte se ele quer. Marque [[OFERTA]]'}. Não faça outra pergunta de descoberta.`,
    };
  }
  // Depois da oferta: levar o lead a decidir (sim ou não), sem enrolar.
  if (ofertas >= 1 && !BUY.test(u) && (STALL.test(u) || NO.test(u) || COLD.test(u) || (state.ultimaOfertaHa != null && state.ultimaOfertaHa >= 1))) {
    if (ofertas >= MAX_OFERTAS) {
      return {
        signal: 'encerrar', floor: null,
        directive: 'VOCÊ JÁ OFERECEU O SUFICIENTE e ele não decidiu. Não ofereça mais nada e não mande prévia. Responda em uma frase, com carinho e sem drama, que quando ele quiser é só te chamar. Marque [[STATUS:frio]].',
      };
    }
    const preco = /(caro|grana|dinheiro|salario|sobrar|receber)/.test(u);
    if (NO.test(u) && !preco) {
      return {
        signal: 'decisao', floor: null,
        directive: `ELE DISSE NÃO. Faça UMA última tentativa curta e firme: ${state.temMimo ? 'ofereça um MIMO (ele escolhe quanto quer te dar, a partir do mínimo, e ganha um presentinho), pergunte quanto e marque [[MIMO:id]]' : 'ofereça a opção mais barata (diferente da que você já ofereceu, se houver) com o preço e pergunte se essa ele pega agora. Marque [[OFERTA]]'}. Se ele recusar de novo, não insista.`,
      };
    }
    return {
      signal: 'decisao', floor: null,
      directive: `ELE AINDA NÃO DECIDIU. Seja decidida e direta, sem enrolar: responda o que ele disse em uma frase${preco ? ' e trate o preço (ofereça a opção mais em conta ou negocie conforme as regras de NEGOCIAÇÃO)' : ''}, lembre em poucas palavras o que ele vai ter${gostos} e peça a decisão agora com uma pergunta de sim ou não. Marque [[OFERTA]]. Não faça pergunta de descoberta, não mande prévia, não invente promoção, prazo ou escassez.${preco ? mimoAlt : ''}`,
    };
  }
  // Prévia já enviada e ainda sem oferta: primeiro alimenta o desejo, depois mostra as opções (sem falar em Pix).
  if ((state.previasEnviadas || 0) >= 1 && ofertas === 0) {
    if ((state.msgsDesdePrevia ?? 0) <= 1) {
      return {
        signal: 'pos_previa', floor: 8,
        directive: `ELE ACABOU DE VER A PRÉVIA. NÃO fale de preço nem de Pix agora. Reaja ao que ele disse com malícia e alimente o desejo: conte, sem detalhes explícitos, que aquilo foi só um gostinho e que no seu cantinho tem muito mais daquilo${gostos}. Termine com uma pergunta provocante sobre o que ele mais quer ver de você. Não mande outra prévia.`,
      };
    }
    return {
      signal: 'opcoes', floor: 8,
      directive: `ELE JÁ VIU A PRÉVIA E ESTÁ COM VONTADE. Apresente 2 opções curtinhas com o preço (a de entrada e a mais completa)${gostos ? ', ligando ao que ele curte' : ''} e pergunte QUAL ele prefere. Não fale em Pix nem em pagamento ainda: o Pix só sai quando ele escolher. Marque [[OFERTA]]. Não mande outra prévia.`,
    };
  }
  if (EXPLICIT.test(u) && state.podePrevia && !ofertas) return SHOW('ELE MANDOU UMA MENSAGEM PICANTE: é desejo alto. Receba com malícia e naturalidade, sem sermão.');
  if (EXPLICIT.test(u)) {
    const canOffer = !recentOffer && ['desejo', 'oferta', 'fechamento'].includes(state.fase);
    return {
      signal: 'explicito', floor: 8,
      directive: `ELE MANDOU UMA MENSAGEM EXPLÍCITA: é desejo alto, não é problema. Responda no personagem, com naturalidade e malícia: mostre que gostou da ousadia dele e que ele te deixou com vontade, sem descrever atos nem partes íntimas e sem sermão.${canOffer ? ` Em seguida, puxe esse desejo para o conteúdo: diga que lá ele vê tudo o que está imaginando${gostos}, apresente as opções com o preço e pergunte qual ele prefere. Marque [[OFERTA]].` : state.podePrevia ? ' Se houver uma prévia que combine, envie com [[PREVIA:id]]; senão, peça permissão de forma provocante para contar o que você guardou para ele.' : ' Termine pedindo permissão de forma provocante para contar o que você guardou só para ele.'}`,
    };
  }
  const hot = (lastUser.match(HOT) || []).length + (lastUser.length > 60 ? 1 : 0);
  if (COLD.test(u)) {
    return {
      signal: 'frio', floor: null,
      directive: `ELE ESFRIOU (resposta curta). Não ofereça nada agora. Reaproxime com leveza: algo divertido ou um carinho e uma pergunta simples sobre ele.`,
    };
  }
  if (hot >= 1 && (state.fase === 'conexao' || !state.fase)) {
    return {
      signal: 'esquentando', floor: hot >= 2 ? 7 : 6,
      directive: `ELE ESTÁ ESQUENTANDO. Passe para a fase DESEJO: reaja ao que ele disse com empolgação, faça ele se sentir especial, crie antecipação ligando o gosto dele${gostos} ao que você guarda só para quem é VIP, e termine pedindo permissão de forma provocante ("quer que eu te conte o que eu separei?").`,
    };
  }
  if ((state.fase === 'conexao' || !state.fase) && (state.msgsLead || 0) >= 3 && !ofertas) {
    return {
      signal: 'esquentar', floor: 6,
      directive: `JÁ DEU DE PAPO DE CONEXÃO: hora de esquentar. Responda o que ele disse em uma frase curta (se ele contou algo ruim, acolha rapidinho e diga que quer melhorar o dia dele). Depois puxe o assunto para você de um jeito provocante, criando curiosidade sobre o seu conteúdo${gostos}, e termine pedindo permissão para contar ou mostrar. Não faça pergunta genérica sobre a vida dele.`,
    };
  }
  // momento certo de mostrar a prévia por conta própria: já há desejo e ainda não houve oferta
  if (state.podePrevia && !ofertas && (state.fase === 'desejo' || (state.interesse ?? 0) >= 7) && (state.msgsLead || 0) >= 3) {
    return SHOW('ELE JÁ ESTÁ COM VONTADE: hora de mostrar um gostinho.');
  }
  if (!recentOffer && (state.interesse ?? 0) >= 8 && state.ofertas === 0) {
    return { signal: 'quente', floor: 8, directive: 'ELE ESTÁ QUENTE e você ainda não ofereceu. Apresente as opções com o preço, com carinho, e pergunte qual ele prefere (sem falar em Pix ainda). Marque [[OFERTA]].' };
  }
  return { signal: null, floor: null, directive: null };
}
