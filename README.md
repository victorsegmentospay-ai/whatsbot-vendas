# 🤖 WhatsBot Vendas — atendimento automático com IA

Bot que conecta no seu WhatsApp por QR Code e responde leads com IA **gratuita** (Groq ou Google Gemini; Claude opcional), usando a base de conhecimento da sua oferta. Ele qualifica, quebra objeções, manda o link de checkout e te avisa quando um lead esquenta.

## O que ele faz
- **Responde com IA** usando só as informações de `knowledge/oferta.md` (não inventa preço nem bônus).
- **Parece humano**: mostra "digitando...", espera alguns segundos e divide respostas longas em até 3 mensagens.
- **Junta mensagens seguidas**: se o lead manda 3 mensagens em sequência, ele responde tudo de uma vez.
- **Qualifica o lead** (frio → morno → quente → comprou) e registra tudo em `data/leads.csv` (abre no Excel).
- **Te alerta no seu WhatsApp** quando tem lead 🔥 quente, quando alguém diz que comprou ou pede atendimento humano.
- **Sai de cena quando você entra**: se você responder um lead manualmente, o bot pausa naquele chat (12h por padrão).
- Ignora grupos, status, canais e mensagens antigas. Pode funcionar só em horário comercial.

## Instalação no Mac (jeito fácil)
1. Instale o **Node.js** (versão LTS): https://nodejs.org
2. Crie sua chave de IA **grátis** (sem cartão) em https://console.groq.com/keys
3. Dê **dois cliques** em `INICIAR-BOT.command`.
   - Na primeira vez ele abre o arquivo `.env`: cole a chave em `GROQ_API_KEY=`, coloque seu número em `OWNER_NUMBER=` (ex.: `5511999999999`), salve e feche.
   - Se o Mac bloquear ("desenvolvedor não identificado"): clique com o botão direito no arquivo → **Abrir** → **Abrir**.
4. Escaneie o QR Code no celular: **WhatsApp → Aparelhos conectados → Conectar aparelho**.

O script instala tudo sozinho, impede o Mac de dormir e reinicia o bot se ele cair.
A sessão fica salva na pasta `auth/`, então não precisa escanear de novo.

**Dica:** crie também uma chave grátis do Gemini em https://aistudio.google.com/apikey e coloque em `GEMINI_API_KEY`. Se a Groq atingir o limite diário, o bot troca para o Gemini automaticamente.

### Instalação manual (Mac, Windows ou Linux)
```bash
npm install
cp .env.example .env   # preencha GROQ_API_KEY e OWNER_NUMBER
npm start
```

## Comandos (digite na conversa com o lead, pelo celular)
| Comando | O que faz |
|---|---|
| `!pausar` | Desliga o bot naquele chat (a mensagem do comando é apagada) |
| `!bot` | Religa o bot naquele chat |
| qualquer mensagem sua | Pausa o bot naquele chat por `HUMAN_PAUSE_HOURS` |

## Configurações (`.env`)
| Variável | Padrão | Descrição |
|---|---|---|
| `AI_PROVIDER` | `groq` | Provedor principal: `groq` (grátis), `gemini` (grátis) ou `anthropic` (pago). Os outros com chave viram reserva |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Modelo da Groq |
| `GEMINI_MODEL` | `gemini-flash-latest` | Modelo do Gemini |
| `BOT_NAME` | `Ana` | Nome com que o bot se apresenta |
| `KNOWLEDGE_FILE` | `oferta.md` | Troque para usar outra oferta (crie outro .md em `knowledge/`) |
| `DEBOUNCE_SECONDS` | `6` | Tempo para juntar mensagens seguidas |
| `HISTORY_LIMIT` | `20` | Quantas mensagens da conversa a IA lembra |
| `HUMAN_PAUSE_HOURS` | `12` | Pausa após você responder manualmente |
| `ONLY_UNKNOWN_CONTACTS` | `false` | `true` = não responde contatos salvos na agenda |
| `WORK_HOURS` | vazio (24h) | Ex.: `08-22` |

A base de conhecimento é relida a cada resposta. Dá para editar a oferta com o bot rodando.

## Deixar rodando 24h
Num computador ou VPS (Ubuntu, Hostinger, Contabo, etc.):
```bash
npm install -g pm2
pm2 start src/index.js --name whatsbot
pm2 logs whatsbot     # ver o QR Code e os logs
pm2 save && pm2 startup
```

## Trocar de número / sessão travada
```bash
npm run reset   # apaga a sessão; no próximo start aparece um novo QR
```

## ⚠️ Importante: risco de banimento
A conexão por QR Code (biblioteca Baileys) **não é oficial**. O WhatsApp pode banir números que se comportam como robô. Para diminuir o risco:
- Use um **número dedicado** (de preferência WhatsApp Business já "aquecido"), nunca o seu pessoal principal.
- O bot só **responde**: ele não dispara mensagens em massa. Não use para disparos.
- Mantenha o "digitando" e o debounce ligados (já vêm por padrão).
- Para operação grande ou com muito volume, migre para a **API oficial (WhatsApp Cloud API)**.

## Estrutura
```
src/index.js    conexão com o WhatsApp, fila de mensagens, comandos, alertas
src/ai.js       prompt de vendas + chamada à IA (Groq/Gemini/Claude com reserva automática)
src/store.js    histórico das conversas, pausas e leads.csv
src/config.js   leitura do .env
INICIAR-BOT.command  inicia o bot no Mac com dois cliques
knowledge/      base de conhecimento da oferta
data/           conversas.json e leads.csv (gerados automaticamente)
auth/           sessão do WhatsApp (NÃO compartilhe esta pasta)
```
