#!/bin/bash
# Volta o Mac ao normal: dorme ao fechar a tampa.
clear
echo "💤 Voltar o Mac ao normal (dormir ao fechar a tampa)"
echo
echo "Atenção: com a tampa fechada o bot para de responder."
echo
DIR="$(cd "$(dirname "$0")" && pwd)"
ORIG="$(cat "$DIR/.sono-original" 2>/dev/null)"; [ -n "$ORIG" ] || ORIG=1
echo "Digite a senha do seu Mac e aperte Enter (a senha não aparece enquanto você digita):"
if sudo pmset -a disablesleep 0 && sudo pmset -a sleep "$ORIG"; then
  rm -f "$DIR/.sono-original"
  echo; echo "✅ Pronto! O Mac volta a dormir ao fechar a tampa."
else
  echo; echo "❌ Não deu certo (senha errada?). Abra este arquivo de novo para tentar."
fi
echo
read -n1 -s -p "Aperte qualquer tecla para fechar esta janela..."
