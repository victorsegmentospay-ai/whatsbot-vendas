# 🤖 WhatsBot Vendas — atendimento automático com IA

Bot que conecta no seu WhatsApp por QR Code e responde leads com IA (Claude), usando a base de conhecimento da sua oferta. Ele qualifica, quebra objeções, manda o link de checkout e te avisa quando um lead esquenta.

## O que ele faz
- **Responde com IA** usando só as informações de `knowledge/oferta.md` (não inventa preço nem bônus).
- **Parece humano**: mostra "digitando...", espera alguns segundos e divide respostas longas em até 3 mensagens.
- **Junta mensagens seguidas**: se o lead manda 3 mensagens em sequência, ele responde tudo de uma vez.
- **Qualifica o lead** (frio → morno → quente → comprou) e registra tudo em `data/leads.csv` (abre no Excel).
- **Te alerta no seu WhatsApp** quando tem lead 🔥 quente, quando alguém diz que comprou ou pede atendimento humano.
- **Sai de cena quando você entra**: se você responder um lead manualmente, o bot pausa naquele chat (12h por padrão).
- Ignora grupos, status, canais e mensagens antigas. Pode funcionar só em horário comercial.

## Instalação (5 minutos)
1. Instale o **Node.js 20 ou superior**: https://nodejs.org
2. Abra o terminal na pasta do projeto e rode:
   ```bash
   npm install
   ```
3. Copie `.env.example` para `.env` e preencha:
   - `ANTHROPIC_API_KEY` → crie em https://console.anthropic.com
   - `OWNER_NUMBER` → seu número pessoal para receber os alertas (ex.: `5511999999999`)
4. Edite `knowledge/oferta.md` com os dados reais da oferta (preço, link, FAQ, garantia).
5. Rode:
   ```bash
   npm start
   ```
6. Escaneie o QR Code no celular: **WhatsApp → Aparelhos conectados → Conectar aparelho**.

Pronto. A sessão fica salva na pasta `auth/`, então não precisa escanear de novo.

## Comandos (digite na conversa com o lead, pelo celular)
| Comando | O que faz |
|---|---|
| `!pausar` | Desliga o bot naquele chat (a mensagem do comando é apagada) |
| `!bot` | Religa o bot naquele chat |
| qualquer mensagem sua | Pausa o bot naquele chat por `HUMAN_PAUSE_HOURS` |

## Configurações (`.env`)
| Variável | Padrão | Descrição |
|---|---|---|
| `AI_MODEL` | `claude-haiku-5-5` | Use `claude-sonnet-5-5` para respostas mais elaboradas |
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
src/ai.js       prompt de vendas + chamada ao Claude + leitura das marcações
src/store.js    histórico das conversas, pausas e leads.csv
src/config.js   leitura do .env
knowledge/      base de conhecimento da oferta
data/           conversas.json e leads.csv (gerados automaticamente)
auth/           sessão do WhatsApp (NÃO compartilhe esta pasta)
```
