#!/usr/bin/env bash
# hook の判定を確かめる自己検査。失敗があれば終了コード 1 を返す。
set -uo pipefail

hooks_dir="$(cd "$(dirname "$0")" && pwd)"
failures=0

# 呼び出し元の Git の環境変数を引き継ぐと、外部のリポジトリを変更することがある。
unset ${!GIT_@}
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

expect() {
  local label="$1" expected="$2" actual="$3"
  if [ "$expected" = "$actual" ]; then
    echo "ok   $label"
  else
    echo "FAIL $label: expected '$expected', got '$actual'"
    failures=$((failures + 1))
  fi
}

sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT
repository="$sandbox/domain"
git init -q "$repository"

repository_root="$(cd "$hooks_dir/../.." && pwd)"
git_root='$(git rev-parse --show-toplevel)'
for config in .claude/settings.json .codex/hooks.json; do
  root="$git_root"
  if [ "$config" = .claude/settings.json ]; then root='$CLAUDE_PROJECT_DIR'; fi
  command="/usr/bin/env bash \"$root/.agents/hooks/stop-verify.sh\""
  expect "$config Stop stop-verify.sh" yes "$(
    jq -se --arg command "$command" '
      length == 1 and any(.[0].hooks.Stop[];
        (.matcher // "") == "" and
        any(.hooks[]; .type == "command" and .command == $command))
    ' "$repository_root/$config" >/dev/null && echo yes || echo no
  )"

  referenced_scripts="$(grep -o '\.[A-Za-z]*/hooks/[A-Za-z0-9_-]*\.sh' "$repository_root/$config" | sort -u)"
  expect "$config refers to a hook script" yes "$([ -n "$referenced_scripts" ] && echo yes || echo no)"
  for script in $referenced_scripts; do
    expect "$config: $script exists" yes "$([ -f "$repository_root/$script" ] && echo yes || echo no)"
  done
done

# パッケージから同期しないスキルも Claude Code で読めること。
skill=unit-integration-tests
source_file=".agents/skills/$skill/SKILL.md"
link=".claude/skills/$skill"
expect "$source_file exists" yes "$([ -f "$repository_root/$source_file" ] && echo yes || echo no)"
expect "$link target" "../../.agents/skills/$skill" "$(readlink "$repository_root/$link")"

run_stop() {
  local output
  output="$(cd "${2:-$repository}" && bash "$hooks_dir/stop-verify.sh" <<< "$1" 2>"$sandbox/stop.err")"
  echo "$?|$output|$(<"$sandbox/stop.err")"
}

first_stop='{"hook_event_name":"Stop","stop_hook_active":false}'
next_stop='{"hook_event_name":"Stop","stop_hook_active":true}'
unresolved='コンフリクトマーカーが残っています。作業範囲外なら変更せず、未解決と報告してください。'
check_failed='コンフリクトマーカーの検査に失敗しました。git grep の終了コードは 128 です。'

printf 'resolved\n' > "$repository/file.txt"
git -C "$repository" add file.txt
expect 'stop-verify passes without conflict markers' '0||' "$(run_stop "$first_stop")"
printf '<<<<<<<\nours\n=======\ntheirs\n>>>>>>>\n' > "$repository/file.txt"
git -C "$repository" add file.txt
expect 'stop-verify blocks conflict markers' "2||$unresolved" "$(run_stop '')"
expect 'stop-verify reports unresolved markers on retry' "0|{\"systemMessage\":\"$unresolved\"}|" \
  "$(run_stop "$next_stop")"

broken_jq_dir="$sandbox/broken-jq"
mkdir "$broken_jq_dir"
printf '#!/bin/sh\nexit 126\n' > "$broken_jq_dir/jq"
chmod +x "$broken_jq_dir/jq"
expect 'stop-verify warns if jq cannot read the retry flag' \
  "0|{\"systemMessage\":\"$unresolved jq で Stop の入力を確認できませんでした。\"}|" \
  "$(PATH="$broken_jq_dir:$PATH" run_stop "$next_stop")"

printf 'resolved\n' > "$repository/file.txt"
expect 'stop-verify blocks staged markers' "2||$unresolved" "$(run_stop "$first_stop")"
git -C "$repository" add file.txt
expect 'stop-verify passes after restaging' '0||' "$(run_stop "$first_stop")"
expect 'stop-verify passes after resolution on retry' '0||' "$(run_stop "$next_stop")"

mkdir "$repository/sub"
for marker in '<<<<<<< HEAD' '>>>>>>> topic' '||||||| base' '=======' '<<<<<<<' '>>>>>>>'; do
  printf '%s\n' "$marker" > "$repository/file.txt"
  expect "stop-verify blocks $marker outside the current directory" "2||$unresolved" \
    "$(run_stop "$first_stop" "$repository/sub")"
done
printf '<<<<<< HEAD\n>>>>>>>example\n========\n' > "$repository/file.txt"
expect 'stop-verify allows similar text' '0||' "$(run_stop "$first_stop")"

printf 'invalid\n' > "$sandbox/bad-index"
expect 'stop-verify reports an unreadable index' "2||$check_failed" \
  "$(GIT_INDEX_FILE="$sandbox/bad-index" run_stop "$first_stop")"
expect 'stop-verify reports a failed check on retry' "0|{\"systemMessage\":\"$check_failed\"}|" \
  "$(GIT_INDEX_FILE="$sandbox/bad-index" run_stop "$next_stop")"

[ "$failures" -eq 0 ]
