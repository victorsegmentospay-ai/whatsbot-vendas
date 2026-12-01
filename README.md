# 💬 WhatsBot Vendas — agentes de atendimento com IA + painel

Bot de WhatsApp que atende como a modelo (com autorização dela), confirma a idade (18+), apresenta os planos, gera o link de pagamento no gateway e entrega o acesso automaticamente quando o pagamento é confirmado. Tudo é configurado por um **painel no navegador**.

## Começar (Mac)
1. Instale o **Node.js** (versão LTS): https://nodejs.org
2. Dê **dois cliques** em `INICIAR-BOT.command`.
   - Se o Mac bloquear: botão direito no arquivo → **Abrir** → **Abrir**.
3. O painel abre sozinho em **http://localhost:3333**. Nele:
   - **Inteligência** → cole a chave grátis da Groq (https://console.groq.com/keys). Opcional: Gemini grátis como reserva.
   - **Modelo & Oferta** → nome da modelo, seu número para alertas e as informações do conteúdo.
   - **Planos** → nome, preço, descrição e a mensagem de entrega (link do grupo VIP/pasta).
   - **Pagamento** → link fixo por plano ou API do gateway.
   - **Simulador** → converse com o bot como cliente para testar antes de ligar.
   - **Início** → escaneie o QR Code com o celular do número do bot.

O iniciador instala tudo, impede o Mac de dormir e reinicia o bot se ele cair. A sessão do WhatsApp fica salva em `auth/`.

## Vários agentes (1 por número)
Na barra lateral do painel, **+ Novo agente** cria um agente com WhatsApp, persona, oferta, planos, conversas e aprendizado próprios. Escaneie o QR Code com o celular do número dele. Todos rodam ao mesmo tempo, na mesma janela.
- **Persona e oferta**: nome da modelo, personalidade/jeito de falar e base de conhecimento.
- **Ajustes do agente**: idade, horário, mensagens de pagamento (vazio = padrão geral).
- **Pagamento** e **Inteligência** valem para todos.
- Arquivos de cada agente: `data/agents/<id>/`. Ao remover, a pasta vai para `data/agentes_removidos/`.

## Aprendizado contínuo
Cada conversa encerrada (venda confirmada, ou 6h sem resposta com pelo menos 3 mensagens do lead) é analisada pela IA: o que aproximou, o que esfriou, objeções e o perfil do lead. A cada 3 análises (ou a cada venda) o agente reescreve o próprio **manual de atendimento**, que entra nas instruções das próximas conversas. O manual aparece na aba **Aprendizado** e pode ser editado à mão; as regras de segurança sempre ficam acima dele. Não é re-treino de modelo: é uma memória de boas práticas que melhora com o volume de conversas.

## Como o atendimento funciona
1. Primeira mensagem do contato → o bot pede a confirmação de **18+** (SIM/NÃO). Quem responde NÃO é bloqueado.
2. A IA conversa de forma humana no tom da persona, cria conexão, descobre o que o lead gosta e só então apresenta o plano que combina com ele. **Não envia nem descreve conteúdo explícito no chat** (isso fica dentro do plano pago).
3. O cliente escolhe o plano → o bot gera a cobrança e envia o link (e o Pix copia e cola, se o gateway devolver).
4. O gateway confirma o pagamento (webhook) → o bot envia a **mensagem de entrega** do plano e te avisa: 💰 VENDA!
5. Se perguntarem com sinceridade se é robô, o bot diz que é a assistente/equipe que cuida das mensagens dela, sem mentir.
6. Pedidos de reembolso, problemas de acesso ou conteúdo personalizado → o bot pausa e te chama.

Você pode assumir qualquer conversa: basta responder pelo celular (o bot pausa naquele chat) ou usar **Conversas → Pausar** no painel. Comandos na conversa: `!pausar` e `!bot`.

## Pagamento com OmegaPay (padrão)
1. No painel da OmegaPay: **Integrações → API → Gerar credenciais**.
2. No painel do bot, aba **Pagamento**: modo **OmegaPay**, cole a chave pública e a secreta e um e-mail seu (a OmegaPay exige e-mail do cliente e o WhatsApp não fornece).
3. Pronto: quando o cliente escolhe um plano, o bot gera o Pix na hora e envia o QR Code e o copia e cola.
4. A confirmação é automática: o bot abre sozinho um túnel público gratuito (Cloudflare) e informa à OmegaPay, em cada cobrança, para onde avisar. Ao receber `TRANSACTION_PAID` (com o token da cobrança conferido), o bot envia o acesso.

O endereço do túnel muda quando o bot reinicia; cobranças criadas antes de reiniciar podem não ser confirmadas automaticamente. Nesses casos use **Vendas → Marcar como pago**. Pelo túnel só o webhook fica acessível: o painel continua disponível apenas no seu computador.

## Pagamento: outro gateway
**Modo "link fixo"**: cole o link de checkout de cada plano na aba Planos. Sem confirmação automática, use **Vendas → Marcar como pago** para liberar o acesso.

**Modo "API do gateway"** (aba Pagamento):
- **URL para criar cobrança** e **token** da API do gateway.
- **Corpo da requisição**: o JSON que o gateway espera, com variáveis como `{{amount_cents}}`, `{{ref}}` e `{{webhook_url}}`.
- **Campos da resposta**: onde o gateway devolve o link (ex.: `data.checkout.url`), o Pix e o ID da cobrança.

**Confirmação automática (webhook)**: o gateway precisa alcançar o bot pela internet. No Mac, use um túnel gratuito:
```bash
brew install cloudflared
cloudflared tunnel --url http://localhost:3333
```
Cole a URL `https://....trycloudflare.com` em **URL pública**, crie um **segredo** e cadastre no gateway:
`https://SUA-URL/webhook/pagamento?secret=SEU_SEGREDO`
Depois informe os campos do webhook (referência/ID, status e quais valores significam "pago").

> O túnel rápido muda de URL quando é reiniciado. Para algo fixo, use um túnel nomeado da Cloudflare ou uma VPS.

## Rodar 24h numa VPS
```bash
git clone https://github.com/victorsegmentospay-ai/whatsbot-vendas && cd whatsbot-vendas
npm install && cp .env.example .env
# no .env: ADMIN_PASSWORD=uma-senha-forte  e  HOST=0.0.0.0
npm install -g pm2 && pm2 start src/index.js --name whatsbot && pm2 save && pm2 startup
```
Painel em `http://IP-DA-VPS:3000` (protegido pela senha).

## ⚠️ Avisos importantes
- **WhatsApp proíbe venda de conteúdo adulto** na sua política comercial, e a conexão por QR Code não é oficial. **O risco de banimento é alto**: use um número dedicado, nunca o seu pessoal, e não faça disparos em massa. O Telegram é a alternativa recomendada para este nicho.
- Venda somente conteúdo da modelo maior de idade e com **autorização por escrito**. Guarde esse documento.
- Confira se o seu gateway aceita esse tipo de produto antes de integrar.

## Estrutura
```
src/index.js     inicialização, trava de cópia única, túnel
src/agents.js    cria/carrega/remove agentes (e migra a versão de agente único)
src/agent.js     um agente: WhatsApp, idade, conversa, checkout, entrega, alertas
src/learn.js     análise de conversas e manual de atendimento
src/ai.js        prompt (persona) + IA com reserva automática
src/server.js    painel, API do painel e webhook do gateway
src/payments.js  criação de cobrança e leitura do webhook
src/plans.js     planos (knowledge/planos.json)
src/store.js     conversas, pedidos e leads.csv
src/config.js    configurações (painel > .env)
public/admin.html  painel
knowledge/       oferta.md e planos.json
data/            settings.json, conversas.json, leads.csv (não vão para o GitHub)
auth/            sessão do WhatsApp (NÃO compartilhe)
```
