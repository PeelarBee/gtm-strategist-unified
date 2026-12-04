#!/bin/zsh
cd "${0:A:h}"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if curl -fsS http://127.0.0.1:4317/api/status >/dev/null 2>&1; then
  open http://127.0.0.1:4317
  exit 0
fi
(sleep 2; open http://127.0.0.1:4317) &
node --env-file-if-exists=.env server.js
read "?Presioná Enter para cerrar."
