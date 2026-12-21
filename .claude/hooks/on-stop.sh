#!/bin/bash
# .claude/hooks/on-stop.sh: hook de Stop do Claude Code, igual em todas as stacks.
# Modelo em docs/standards/ai/on-stop.sh; o porquê em decisions/2026-12-18-hook-de-stop-e-check.md.
#
# Roda scripts/check.sh quando o agente quer parar. Passou: exit 0. Falhou: exit 2 com o fim do
# log no stderr, e o agente volta para corrigir. Na quarta falha seguida, libera com systemMessage.
# Roda local e em sessão na nuvem, mas não roda nada quando o estado (HEAD, diff e não rastreados)
# é o mesmo da última checagem que passou ou que já liberou. Commit novo muda o estado, então o
# agente que commita antes de parar também passa pela checagem.

cd "$CLAUDE_PROJECT_DIR" || exit 2

# O git lê o objeto de substituição (git replace, em refs/replace) no lugar do commitado, sem commit
# nenhum, e o ls-tree, o cat-file e o diff do estado seguiriam o objeto trocado. GIT_NO_REPLACE_OBJECTS
# desliga o replace e vence o core.useReplaceRefs de qualquer config. Pasta de objetos herdada do
# ambiente também sai: o git leria dela um objeto com o id do commitado e outro conteúdo.
export GIT_NO_REPLACE_OBJECTS=1
unset GIT_REPLACE_REF_BASE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES

# O git lê a config do repositório e a dos submódulos, que o agente pode editar, e core.fsmonitor e
# filtros executam comando fora do sandbox. Desliga os dois para todo git deste hook e do
# scripts/check.sh (as variáveis GIT_CONFIG_* valem nos processos filhos e nos submódulos).
git_config_n=0
safe_git_config() {
  export "GIT_CONFIG_KEY_$git_config_n=$1" "GIT_CONFIG_VALUE_$git_config_n=$2"
  git_config_n=$((git_config_n + 1))
}
# $1: a saída de git config --name-only --get-regexp '^filter\.'
disable_filters() {
  local filter_name filter_key
  while IFS= read -r filter_name; do
    [ -n "$filter_name" ] || continue
    for filter_key in clean smudge process; do safe_git_config "filter.$filter_name.$filter_key" ""; done
    safe_git_config "filter.$filter_name.required" false
  done < <(printf '%s\n' "$1" | sed -n 's/^filter\.\(.*\)\.[^.]*$/\1/p' | sort -u)
  export GIT_CONFIG_COUNT=$git_config_n
}
# A config que chega pelo ambiente também conta: GIT_CONFIG_COUNT é sobrescrita aqui, e
# GIT_CONFIG_PARAMETERS (o git -c), que vence a GIT_CONFIG_COUNT, é descartada.
unset GIT_CONFIG_PARAMETERS
safe_git_config core.fsmonitor false
disable_filters "$(git config --name-only --get-regexp '^filter\.' 2>/dev/null)"
# Filtro configurado só no .git/config de um submódulo não aparece acima, e o diff do estado entra nos
# submódulos. A leitura já roda com o fsmonitor desligado; o "|| :" segue para o próximo submódulo
# quando um não tem filtro.
disable_filters "$(git submodule foreach --quiet --recursive \
  'export GIT_NO_REPLACE_OBJECTS=1; git config --name-only --get-regexp "^filter\." || :' 2>/dev/null)"

# Turno novo (o Stop não veio de um bloqueio deste hook) zera o contador de tentativas.
input=""
[ -t 0 ] || input="$(cat)"
continuing=false
case "$input" in *'"stop_hook_active":true'* | *'"stop_hook_active": true'*) continuing=true ;; esac

digest() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -c1-16; }

# Estado fora do repositório, na home do usuário (não em /tmp compartilhado) e com nome por projeto.
state_dir="${XDG_CACHE_HOME:-$HOME/.cache}/claude-check"
mkdir -p "$(dirname "$state_dir")" 2>/dev/null
mkdir -m 700 "$state_dir" 2>/dev/null
if [ -L "$state_dir" ] || [ ! -d "$state_dir" ] || [ ! -O "$state_dir" ] || [ ! -w "$state_dir" ]; then
  echo "{\"systemMessage\": \"on-stop.sh: sem acesso a $state_dir, nada foi checado\"}"
  exit 0
fi
key="$(basename "$PWD")-$(pwd -P | digest)"
tries="$state_dir/$key.tries"
passed="$state_dir/$key.passed"
failed="$state_dir/$key.failed"
released="$state_dir/$key.released"
log="$state_dir/$key.log"
[ "$continuing" = true ] || rm -f "$tries"

# Sem commit no git não há versão confiável do scripts/check.sh, então o hook não roda nada.
if ! git rev-parse -q --verify HEAD >/dev/null 2>&1; then
  echo '{"systemMessage": "on-stop.sh: sem commit no git, o hook não roda o scripts/check.sh"}'
  exit 0
fi
# O scripts/check.sh do commit: modo e blob, vazios quando o commit não tem o arquivo.
read -r check_mode _ check_blob _ < <(git ls-tree HEAD -- scripts/check.sh 2>/dev/null)
if [ -z "$check_blob" ] && [ ! -e scripts/check.sh ] && [ ! -L scripts/check.sh ]; then
  echo '{"systemMessage": "on-stop.sh: scripts/check.sh não existe, nada foi checado"}'
  exit 0
fi

# O hook roda fora do sandbox, então só executa o scripts/check.sh commitado: link simbólico (no disco
# ou no commit, onde o blob é o caminho do alvo), arquivo fora do commit, arquivo do commit apagado do
# disco ou bytes diferentes do commit contam como falha, sem executar. Quem muda esse arquivo é o dev,
# no PR. A comparação é por hash porque git diff ignora arquivo marcado com skip-worktree ou
# assume-unchanged. Filtro (filter=) executa comando, então check.sh com filtro é recusado (o que conta
# é o driver configurado, não o nome que o check-attr imprime); a conversão de fim de linha (eol,
# autocrlf, ident) é embutida no git e entra no hash.
guard=""
if [ -L scripts/check.sh ]; then
  guard="scripts/check.sh é link simbólico"
elif [ -z "$check_blob" ]; then
  guard="scripts/check.sh não está commitado"
elif [ "$check_mode" != 100644 ] && [ "$check_mode" != 100755 ]; then
  guard="scripts/check.sh não é um arquivo comum no commit"
elif [ ! -f scripts/check.sh ]; then
  guard="scripts/check.sh está no commit, mas não está no disco"
elif filter_name="$(git check-attr filter -- scripts/check.sh)" && filter_name="${filter_name##*: }" &&
  { git config --get "filter.$filter_name.clean" || git config --get "filter.$filter_name.smudge" ||
    git config --get "filter.$filter_name.process"; } >/dev/null 2>&1; then
  guard="scripts/check.sh tem filtro do git configurado"
elif [ "$(git hash-object -- scripts/check.sh 2>/dev/null)" != "$check_blob" ]; then
  guard="scripts/check.sh tem mudança não commitada"
# Executa o conteúdo do blob, não o arquivo do disco: entre a conferência e a execução, um processo em
# segundo plano poderia trocar o arquivo. O $0 segue scripts/check.sh, de onde o script tira a pasta.
# O "." no fim guarda as quebras de linha finais, que o $(...) cortaria.
elif ! check_source="$(git cat-file blob "$check_blob" && echo .)"; then
  guard="scripts/check.sh do commit não pôde ser lido"
# O git não confere o id do objeto que lê: um objeto forjado no .git/objects ou num alternate, com o id
# do blob commitado, traria outro conteúdo. O hash dos bytes que vão rodar tem de ser o do blob.
elif check_source="${check_source%.}" &&
  [ "$(printf '%s' "$check_source" | git hash-object --stdin)" != "$check_blob" ]; then
  guard="scripts/check.sh lido do git não confere com o blob do commit"
fi

# O estado numa função, e não direto no $(...): o bash 3.2 do macOS, que o Claude Code aberto por app
# gráfico acha no PATH, não entende o case dentro de $(...), e o estado viraria um texto fixo.
current_state() {
  git rev-parse -q --verify HEAD
  git diff HEAD --binary --no-ext-diff --no-textconv -- .
  git ls-files -z --others --exclude-standard -- . | while IFS= read -r -d '' file; do
    printf '%s\n' "$file"
    git hash-object --no-filters -- "$file" 2>/dev/null
  done
  # Arquivo marcado com skip-worktree (S) ou assume-unchanged (minúscula) some do diff: entra pelo hash.
  git ls-files -v -z -- . | while IFS= read -r -d '' entry; do
    case "$entry" in
    [a-z]\ * | S\ *)
      printf '%s\n' "${entry#? }"
      git hash-object --no-filters -- "${entry#? }" 2>/dev/null
      ;;
    esac
  done
  # Submódulo sujo aparece no diff do pai só como marcador; o conteúdo dele entra aqui. O foreach limpa o
  # GIT_NO_REPLACE_OBJECTS do ambiente de cada submódulo, então o comando exporta de novo.
  git submodule foreach --quiet --recursive \
    'export GIT_NO_REPLACE_OBJECTS=1; git rev-parse -q --verify HEAD; git diff HEAD --binary --no-ext-diff --no-textconv; git ls-files --others --exclude-standard' 2>/dev/null
}
state="$(current_state | digest)"
if [ -z "$guard" ]; then
  [ -f "$passed" ] && [ "$(cat "$passed")" = "$state" ] && exit 0
  if [ -f "$released" ] && [ "$(cat "$released")" = "$state" ]; then
    echo '{"systemMessage": "scripts/check.sh segue falhando neste estado; o hook já liberou o agente depois de 3 tentativas"}'
    exit 0
  fi
fi

if [ -n "$guard" ]; then
  printf '%s. O hook só roda o scripts/check.sh commitado; quem muda esse arquivo é o dev.\n' "$guard" >"$log"
# Agente devolvido por este hook sem mudar nada: reaproveita o log da falha em vez de rodar de novo.
elif [ "$continuing" = true ] && [ -n "$state" ] && [ -f "$failed" ] && [ "$(cat "$failed")" = "$state" ] && [ -f "$log" ]; then
  :
elif bash -c "$check_source" scripts/check.sh >"$log" 2>&1 </dev/null; then
  # A checagem passou: o agente pode parar.
  rm -f "$tries" "$failed" "$released"
  printf '%s\n' "$state" >"$passed"
  exit 0
else
  printf '%s\n' "$state" >"$failed"
fi

# Falhou três vezes seguidas: libera, para uma checagem que nunca passa não prender a sessão.
echo try >>"$tries"
if [ "$(wc -l <"$tries" | tr -d ' ')" -gt 3 ]; then
  rm -f "$tries"
  [ -n "$state" ] && printf '%s\n' "$state" >"$released"
  echo '{"systemMessage": "scripts/check.sh ainda falha depois de 3 tentativas; o agente parou sem passar na checagem"}'
  exit 0
fi

# Mostra ao agente o que falhou e o manda de volta.
echo "scripts/check.sh falhou:" >&2
tail -n 80 "$log" | tail -c 8000 >&2
echo "If a check is wrong or you can't reach something, don't work around it. Say what's blocking you." >&2
# Mantenha este echo: stdout vazio com "no such file" no stderr faz o Claude Code achar que o hook sumiu.
echo "Checks failed"
exit 2
