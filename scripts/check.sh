#!/usr/bin/env bash
# scripts/check.sh: parte rápida do DoD do agentes-chat, abaixo de uns 2 minutos.
# Modelo em PopcodeMobile/coding-standards, ai/web-tanstack-start/check.sh (bun). Roda tudo, lista o que falhou e sai 1 se algo falhou.
# O hook de Stop do Claude Code (.claude/hooks/on-stop.sh) roda este script antes de o agente parar.
# Só no CI (mais lento que o hook): bun test (a suíte passa de 8 minutos local), bun run build e o resto de bun run ci:local.

cd "$(dirname "$0")/.." || exit 1
failed=""
run() {
  name=$1
  shift
  echo "==> $name: $*"
  "$@" || failed="$failed $name"
}

[ -d node_modules ] || run dependencias bun install --frozen-lockfile
run lint bun run lint
run tipos bun run typecheck
run fronteiras bun run check:boundaries
# Testes de aceite: a suíte completa fica no CI, então a pasta roda aqui, com o nome.
[ -d tests/acceptance ] && run aceite bun test tests/acceptance

if [ -n "$failed" ]; then
  echo
  echo "check.sh falhou em:$failed"
  exit 1
fi
echo
echo "check.sh: tudo passou"
