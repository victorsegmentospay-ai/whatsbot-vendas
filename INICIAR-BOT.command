#!/bin/bash
# Clique duas vezes neste arquivo no Mac para iniciar o bot.
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js não encontrado. Instale em https://nodejs.org (versão LTS) e abra este arquivo de novo."
  open "https://nodejs.org"
  read -n 1 -s -r -p "Pressione qualquer tecla para fechar..."
  exit 1
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "📝 Criei o arquivo .env. Cole sua GROQ_API_KEY (grátis em https://console.groq.com/keys), salve e feche."
  open "https://console.groq.com/keys"
  open -e .env
  read -n 1 -s -r -p "Depois de salvar o .env, pressione qualquer tecla para continuar..."
  echo
fi

if [ ! -d node_modules ]; then
  echo "📦 Instalando dependências (só na primeira vez)..."
  npm install --no-fund --no-audit || { read -n 1 -s -r -p "Erro na instalação. Pressione uma tecla..."; exit 1; }
fi

# Impede o Mac de dormir enquanto o bot roda
caffeinate -dimsu -w $$ &

while true; do
  npm start
  echo "🔁 O bot parou. Reiniciando em 5 segundos (feche esta janela para encerrar)..."
  sleep 5
done
