#!/bin/bash
# Clique duas vezes neste arquivo no Mac para iniciar o bot.
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "❌ Node.js não encontrado. Instale em https://nodejs.org (versão LTS) e abra este arquivo de novo."
  open "https://nodejs.org"
  read -n 1 -s -r -p "Pressione qualquer tecla para fechar..."
  exit 1
fi

[ -f .env ] || cp .env.example .env

if [ ! -d node_modules ] || [ package.json -nt node_modules/.package-lock.json ]; then
  echo "📦 Instalando dependências..."
  npm install --no-fund --no-audit || { read -n 1 -s -r -p "Erro na instalação. Pressione uma tecla..."; exit 1; }
fi

# Abre o painel no navegador
(sleep 5; open "http://localhost:$(grep -E "^PORT=" "$(dirname "$0")/.env" 2>/dev/null | cut -d= -f2 | tr -d "[:space:]" || echo 3333)") &

# Impede o Mac de dormir enquanto o bot roda
caffeinate -dimsu -w $$ &

while true; do
  node src/index.js
  if [ $? -eq 3 ]; then
    read -n 1 -s -r -p "Pressione qualquer tecla para fechar..."
    exit 0
  fi
  echo "🔁 O bot parou. Reiniciando em 5 segundos (feche esta janela para encerrar)..."
  sleep 5
done
