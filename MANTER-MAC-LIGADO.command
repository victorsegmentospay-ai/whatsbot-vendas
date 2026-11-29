#!/bin/bash
# Mantém o Mac funcionando com a tampa fechada, para o bot continuar respondendo.
clear
echo "🔋 Manter o Mac ligado com a tampa fechada"
echo
echo "Com isso o Mac NÃO dorme ao fechar a tampa: o bot, os pagamentos e os avisos continuam funcionando."
echo "Dica: deixe o Mac na tomada e não guarde fechado dentro de mochila/bolsa (esquenta)."
echo
DIR="$(cd "$(dirname "$0")" && pwd)"
[ -f "$DIR/.sono-original" ] || pmset -g | awk '$1=="sleep"{print $2}' > "$DIR/.sono-original"
echo "Digite a senha do seu Mac e aperte Enter (a senha não aparece enquanto você digita):"
if sudo pmset -a disablesleep 1 && sudo pmset -a sleep 0; then
  echo
  echo "✅ Pronto! Pode fechar a tampa: o bot continua rodando."
  echo "   Para voltar ao normal, abra DESFAZER-MAC-LIGADO.command"
else
  echo
  echo "❌ Não deu certo (senha errada?). Abra este arquivo de novo para tentar."
fi
echo
read -n1 -s -p "Aperte qualquer tecla para fechar esta janela..."
