#!/usr/bin/env bash
# hook の判定を確かめる自己検査。失敗があれば終了コード 1 を返す。
set -uo pipefail

hooks_dir="$(cd "$(dirname "$0")" && pwd)"
failures=0

# テストの送信先を、実行者の remote.*.push などの設定に左右させない。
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

# パスに main を含む場所(domain)でも判定が変わらないことを、すべてのケースで確かめる。
sandbox="$(mktemp -d)"
trap 'rm -rf "$sandbox"' EXIT
repository="$sandbox/domain"
git init -q "$repository"
git init -q "$sandbox/launcher"
git -C "$sandbox/launcher" symbolic-ref HEAD refs/heads/feature

# 判定は現在のブランチにも依存するため、ブランチを決めたリポジトリを対象にする。
on_branch() {
  branch="$1"
  git -C "$repository" symbolic-ref HEAD "refs/heads/$branch"
}

# 終了コードと標準エラーを 1 行で返す。
result_of() {
  local reason
  reason="$("$@" 2>&1 >/dev/null)"
  echo "$? $reason"
}

# hook を起動した場所ではなく入力の cwd で判定することを確かめるため、リポジトリへ移動せずに動かす。
run_policy() {
  jq -cn --arg command "$1" --arg cwd "$repository" \
    '{cwd: $cwd, tool_name: "Bash", tool_input: {command: $command}}' |
    bash "$hooks_dir/pre-tool-use-policy.sh"
}

# Antigravity の既定の作業場所はトップレベルの cwd。hook の起動場所は常に feature にする。
run_json_decision() {
  jq -cn --arg command "$1" --arg message "${2:-}" --arg cwd "$repository" \
    '{cwd: $cwd, toolCall: {name: "run_command", args: {CommandLine: $command}}, lastUserInput: $message}' |
    (cd "$sandbox/launcher" && bash "$hooks_dir/pre-tool-use-json-decision.sh")
}

json_decision() {
  run_json_decision "$@" | jq -r .decision
}

allowed='0 '
blocked_reason='Blocked: force push to main is not allowed.'

# 同じコマンドは、どのエージェントの入力でも同じ判定になる。
expect_both() {
  local decision="$1" command="$2" expected="$allowed"
  [ "$decision" = allow ] || expected="2 ${3:-$blocked_reason}"
  expect "policy: $decision on $branch: $command" "$expected" "$(result_of run_policy "$command")"
  expect "json decision: $decision on $branch: $command" "$decision" "$(json_decision "$command")"
}

force_push='git push --force origin main'

on_branch feature
expect_both deny "$force_push"
expect_both deny 'git push --force-with-lease origin main'
expect_both deny 'git push --force --all origin'
expect_both deny 'git push -f --branches origin'
expect_both deny 'git push --mirror origin'
expect_both allow 'git push --all origin'
expect_both allow 'git push --branches origin'
expect_both deny 'git push -f origin main'
expect_both deny 'git push -uf origin main'
expect_both deny 'git push origin +main'
expect_both deny 'git push -f origin :'
expect_both deny 'git push origin +:'
expect_both deny 'git push -f origin "refs/heads/*:refs/heads/*"'
expect_both deny 'git push origin "+refs/heads/*:refs/heads/*"'
expect_both deny 'git push --force origin refs/heads/\*:refs/heads/\*'
expect_both allow 'git push --force origin refs/heads/\*:refs/heads/review/\*'
expect_both allow "git push origin +: '^refs/heads/main'"
expect_both allow "git push --force origin 'refs/heads/*:refs/heads/*' '^refs/heads/ma*'"
expect_both deny "git push origin +: '^refs/heads/feature'"
expect_both deny "git push origin +: '^main'"
expect_both deny 'git push origin +: # ^refs/heads/main'
expect_both deny "git push -f origin '#123' main"
expect_both deny 'git push -f origin "#123" main'
expect_both allow "git push -f origin '#123' feature"
expect_both deny "git push -f origin 'feat(1)' main"
expect_both deny "git push -f origin 'feat>one' main"
expect_both deny "git push -f -o '' origin main"
expect_both deny "bash -lc 'git push -f origin main'"
expect_both deny "env bash -c 'git push -f origin main'"
expect_both deny "bash -e -c 'git push -f origin main'"
expect_both deny "bash --norc -euo pipefail -c 'git push -f origin main'"
expect_both allow "env bash -c 'git push -f origin feature'"
expect_both allow "bash -c 'echo ok' 'git push -f origin main'"
expect_both allow 'git push -f origin feature # main'
expect_both deny $'git push -f origin feature # main\ngit push -f origin main'
expect_both allow "git push -f origin '^refs/heads/main' ':'"
expect_both deny "git push origin +feature:main '^refs/heads/feature'"
expect_both allow 'git push --force-if-includes origin :'
expect_both deny 'git push --force-if-includes --force-with-lease origin :'
expect_both allow 'git push origin :'
expect_both allow 'git push origin +feature :'
expect_both allow 'git push origin +feature "refs/heads/*:refs/heads/*"'
expect_both deny 'git push origin feature +:'
expect_both deny 'git push origin : -f'
expect_both allow 'git push origin "refs/heads/*:refs/heads/*"'
expect_both allow 'git push -f origin "refs/heads/*:refs/heads/review/*"'
expect_both allow 'git push -f origin "refs/tags/*:refs/tags/*"'
expect_both deny 'git -c push.default=matching push -f origin'
expect_both deny 'git -c Push.Default=matching push -f'
expect_both allow 'git -c push.default=matching push -f origin feature'
git -C "$repository" config push.default matching
expect_both allow 'git push --force-with-lease=feature origin'
expect_both allow 'git push --force-with-lease=refs/heads/feature:abc origin'
expect_both deny 'git push --force-with-lease=main origin'
expect_both deny 'git push --force-with-lease=refs/heads/main:abc origin'
expect_both deny 'git push --force-with-lease=feature --force origin'
expect_both deny 'git push --force-with-lease=feature origin +main'
expect_both deny 'git push --force-with-lease origin'
expect_both allow 'git push origin'
expect_both allow 'git push -f --tags origin'
expect_both deny 'git push -f --follow-tags origin'
expect_both deny 'git push -f -o "ci.variable=MSG=ready now" origin'
expect_both deny "git push -f --push-option='ci.variable=MSG=ready now' origin"
expect_both deny 'git push -f -o ci.variable=MSG=ready\ now origin'
expect_both allow 'git push -f -o "ci.variable=MSG=ready now" origin feature'
expect_both allow 'git push -f origin HEAD'
expect_both allow 'git -c push.default=current push -f origin'
expect_both deny 'git push -fo ci.skip origin'
expect_both deny 'git push -fofoo origin'
expect_both allow 'git push -ofoo origin'
expect_both allow 'git push -fo ci.skip origin feature'
expect_both deny 'git push -f --recurse-submodules check origin'
expect_both deny 'git push -f --receive-pack git-receive-pack origin'
expect_both deny 'git push -f --exec git-receive-pack origin'
expect_both deny 'git push -f --recu check origin'
expect_both deny 'git push -f --rece git-receive-pack origin'
expect_both deny 'git push -f --e git-receive-pack origin'
expect_both allow 'git push -f --recurse-submodules check origin feature'

# コマンドの指定、リモートの push 設定、push.default の順で送信先が決まる。
git -C "$repository" config remote.origin.push feature
expect_both allow 'git push --force-with-lease origin'
expect_both deny 'git push --force-with-lease origin main'
git -C "$repository" config --add remote.origin.push ':'
expect_both deny 'git -c push.default=current push --force origin'
git -C "$repository" config --replace-all remote.origin.push ':'
git -C "$repository" config push.default current
expect_both deny 'git push --force-with-lease origin'
expect_both allow 'git push --force-with-lease origin feature'
expect_both allow 'git push --force-with-lease other'
expect_both allow 'git push origin'
git -C "$repository" config remote.origin.push '+:'
expect_both deny 'git push origin'
git -C "$repository" config --add remote.origin.push '^refs/heads/main'
expect_both allow 'git push origin'
git -C "$repository" config --unset-all remote.origin.push
# --tags を取り消しても、先に指定した --all は残る。
expect_both deny 'git push -f --all --tags --no-tags origin'
expect_both deny 'git push -f --branches --tags --no-tags origin'
expect_both allow 'git push -f --tags --no-tags origin'

git -C "$repository" config branch.feature.remote origin
git -C "$repository" config branch.feature.merge refs/heads/main
git -C "$repository" config push.default upstream
git -C "$repository" config branch.main.merge refs/heads/feature
expect_both deny 'git push -f origin main'
git -C "$repository" config branch.main.remote origin
expect_both allow 'git push -f origin main'
git -C "$repository" config --add branch.main.merge refs/heads/other
expect_both deny 'git push -f origin main'
git -C "$repository" config --remove-section branch.main
expect_both deny 'git push --force-with-lease origin feature'
expect_both deny 'git push -f origin refs/heads/feature'
expect_both allow 'git push -f origin feature:feature'
expect_both allow 'git push -f origin +feature'
expect_both allow 'git -c remote.origin.push=refs/heads/feature:refs/heads/review push -f origin feature'
expect_both deny 'git -c remote.origin.push=refs/heads/other:refs/heads/review push -f origin feature'
expect_both deny 'git push --force-with-lease origin'
expect_both deny 'git push -f'
expect_both allow 'git push --force-with-lease origin HEAD'
expect_both allow 'git -c push.default=current push -f origin'
git -C "$repository" config branch.feature.merge refs/heads/feature
expect_both allow 'git push -f origin'
git -C "$repository" config remote.other.push ':'
git -C "$repository" config remote.pushDefault other
expect_both deny 'git push -f'
git -C "$repository" config branch.feature.pushRemote origin
expect_both allow 'git push -f'
expect_both deny 'git push -f --repo=other'
expect_both deny 'git push -f --repo other'
expect_both deny 'git push -f --rep=other'
expect_both deny 'git push -f --rep origin other'
git -C "$repository" config --remove-section branch.feature
git -C "$repository" config --remove-section remote.other
git -C "$repository" config --unset remote.pushDefault
expect_both deny 'git -c remote.origin.push=+: push origin'
git -C "$repository" config push.default current

split_reason='Blocked: ブランチ切り替え後の宛先を確認できません。切り替えと force push を別々に実行してください。'
# ブランチ名だけを渡すと、Git は設定から宛先と強制指定を補う。
git -C "$repository" config remote.origin.push '+refs/heads/feature:refs/heads/main'
expect_both deny 'git push origin feature'
expect_both deny 'git push origin other feature'
expect_both deny 'git push origin heads/feature'
expect_both deny 'git push origin refs/heads/feature'
expect_both allow 'git push origin feature:feature'
expect_both allow 'git push origin +feature'
expect_both allow 'git push origin HEAD'
expect_both allow 'git push origin other'
expect_both allow 'git push other feature'
expect_both allow "git push origin feature '^refs/heads/main'"
git -C "$repository" config remote.origin.push 'refs/heads/feature:refs/heads/main'
expect_both allow 'git push origin feature'
expect_both deny 'git push --force-with-lease origin feature'
expect_both deny 'git push --force-with-lease --delete --no-delete origin feature'
expect_both allow 'git push --force-with-lease --no-delete --delete origin feature'
expect_both deny 'git push -fd --no-del origin feature'
expect_both allow 'git push -f --no-de -d origin feature'
git -C "$repository" config remote.origin.push '+refs/heads/work/*:refs/heads/*'
expect_both deny 'git push origin work/main'
expect_both allow 'git push origin work/feature'
git -C "$repository" config remote.origin.push 'refs/heads/*:refs/heads/review/*'
expect_both allow 'git push -f origin main'
# --delete ではブランチ名をそのまま削除先にし、tag の直後の名前はタグとして扱う。
expect_both allow 'git push --delete origin main'
expect_both deny 'git push --force-with-lease --delete origin main'
expect_both deny 'git push --force-with-lease --de origin main'
expect_both deny 'git push --force-with-lease --del origin main'
expect_both allow 'git push --force-with-lease -d --no-de origin main'
expect_both deny 'git push --force-with-lease -d origin main'
expect_both deny 'git push -fd origin main'
expect_both deny 'git push origin main -df'
expect_both allow 'git push -fd origin feature'
expect_both allow 'git push -fd origin tag main'
expect_both allow 'git push --force --delete origin tag main feature'
expect_both deny 'git push -fd origin tag release main'
expect_both deny 'git push -fd origin tag - main'
expect_both allow 'git push -fd origin tag - feature'
expect_both deny 'git push -fd origin main tag release'
expect_both deny 'git push --force --delete origin --push-opt tag main'
expect_both deny 'git push -fd origin --pu=tag main'
expect_both deny 'git push --pu -- -fd origin main'
expect_both allow 'git push -d origin --pu --force main'
expect_both deny 'git push -fd origin -- tag -v main'
expect_both allow 'git push -fd origin -- tag -v feature'
expect_both deny 'git push -fd --end-of-options origin tag --push-option main'
expect_both deny 'git push --force-with-lease origin :main'
git -C "$repository" config --add remote.origin.push '^refs/heads/main'
expect_both allow 'git push -f origin main'
git -C "$repository" config --replace-all remote.origin.push 'refs/heads/main:refs/heads/review'
expect_both allow 'git push --force-with-lease origin main'
git -C "$repository" config --add remote.origin.push '^refs/heads/main'
expect_both deny 'git push --force-with-lease origin main'
git -C "$repository" config --replace-all remote.origin.push '^refs/heads/main'
git -C "$repository" config --add remote.origin.push 'refs/heads/main:refs/heads/review'
expect_both deny 'git push --force-with-lease origin main'
git -C "$repository" config --replace-all remote.origin.push ':'
git -C "$repository" config --add remote.origin.push '^refs/heads/main'
git -C "$repository" config --add remote.origin.push 'refs/heads/main:refs/heads/review'
expect_both deny 'git push --force-with-lease origin main'
git -C "$repository" config --replace-all remote.origin.push '+refs/heads/*:refs/heads/*'
git -C "$repository" config --add remote.origin.push '^refs/heads/ma*'
expect_both allow 'git push origin main'
git -C "$repository" config --unset-all remote.origin.push

git -C "$repository" config remote.origin.mirror true
expect_both deny 'git push --all origin'
expect_both deny 'git push --branches origin'
expect_both deny 'git push --tags origin'
expect_both deny 'git push --tags'
expect_both allow 'git push --tags other'
expect_both deny 'git push origin'
expect_both deny 'git push'
expect_both allow 'git push other'
expect_both allow 'git -c remote.origin.mirror=false push origin'
git -C "$repository" config --unset remote.origin.mirror
expect_both deny 'git -c remote.origin.mirror=yes push origin'

git -C "$repository" config branch.feature.pushRemote origin
git -C "$repository" config branch.main.pushRemote backup
git -C "$repository" config remote.backup.push '+:'
expect_both allow 'git push'
expect_both deny 'git switch main && git push' "$split_reason"
expect_both allow 'git switch main && git push origin'
git -C "$repository" config --unset remote.backup.push
git -C "$repository" config remote.backup.mirror true
expect_both deny 'git checkout main && git push' "$split_reason"
git -C "$repository" config remote.backup.mirror false
expect_both allow 'git switch main && git push'
git -C "$repository" config --remove-section branch.main
git -C "$repository" config --remove-section branch.feature
git -C "$repository" config --remove-section remote.backup

expect_both deny 'git switch main && git push -f origin HEAD' "$split_reason"
expect_both deny 'git checkout main; git push --force-with-lease' "$split_reason"
expect_both allow 'git switch main && git push origin HEAD'
expect_both allow 'git checkout main && git push -f origin feature'
expect_both allow 'git checkout main'
expect_both deny 'git push -f origin HEAD:main'
expect_both deny 'git push origin +feature:refs/heads/main'
expect_both deny 'git push -f origin feature:heads/main'
expect_both deny 'git fetch; git push -f origin main'
expect_both deny $'git push \\\n  -f origin main'
expect_both deny 'git -C app push -f origin "main" 2>&1 | tail -3'
expect_both deny 'git -c push.default=current push -f origin main'
expect_both deny '/usr/bin/git push -f origin main'
expect_both deny 'git push -f 2>&1 origin main'
expect_both deny 'echo "$(git push -f origin main)"'
expect_both deny 'echo "$(git status)" && git push -f origin main'
expect_both deny 'echo `git push -f origin main`'
expect_both allow 'git push -f origin feature > main'
expect_both allow 'git push origin main'
expect_both allow 'git push -u origin main'
expect_both allow 'git push --follow-tags origin main'
expect_both allow 'git push -f'
expect_both allow 'git push -f origin'
expect_both allow 'git push -f origin HEAD'
expect_both allow 'git push -f origin feature'
expect_both allow 'git push -f origin main:feature'
expect_both allow 'git push -f main feature'
expect_both allow 'git push -f origin "$BRANCH"'
expect_both allow 'git push --force-with-lease origin "$(git branch --show-current)"'
expect_both allow 'echo main && git push -f origin feature'
expect_both allow 'git commit -m "git push -f origin main"'
expect_both allow $'gh pr create --body "$(cat <<\'EOF\'\n## 概要\nforce push を止める(github)\nEOF\n)"'

on_branch main
expect 'json decision uses the command directory over the default cwd' deny \
  "$(jq -cn --arg cwd "$sandbox/launcher" --arg dir "$repository" \
    '{cwd: $cwd, toolCall: {args: {CommandLine: "git push -f", Cwd: $dir}}}' |
    bash "$hooks_dir/pre-tool-use-json-decision.sh" | jq -r .decision)"
expect_both deny 'git push -f'
expect_both deny 'git push --force origin'
expect_both deny 'git push -f origin HEAD'
expect_both deny 'git push -f origin @'
expect_both deny 'git push -f origin "$BRANCH"'
expect_both deny 'git push --force-with-lease origin "$(git branch --show-current)"'
expect_both deny 'git push -f origin 2>&1'
expect_both deny 'git push -f origin > push.log'
expect_both deny 'git push -f && echo done'
expect_both deny 'git push -f 2>&1 | tail -3'
# 値を取るオプションの値は、リモートに数えない。
for option in -o --push-option --repo; do
  expect_both deny "git push -f $option value origin"
done
expect_both allow 'git push'
expect_both allow 'git push origin HEAD'
expect_both allow 'git push -f origin feature'
# --tags は最後の指定で決まり、取り消されたら通常の宛先を検査する。
expect_both deny 'git push --force-with-lease --tags --no-tags origin'
expect_both deny 'git push -f --tags --no-tags origin'
expect_both allow 'git push -f --no-tags --tags origin'
expect_both allow 'git push -f --tags --no-tags origin feature'

# 同じ名前のタグがあると、短縮した参照名は heads/main になる。
# 署名や commit hook などの個人設定で準備が失敗しないようにし、タグができたことも確かめる。
git -C "$repository" -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false \
  -c core.hooksPath=/dev/null commit -q --allow-empty -m initial
git -C "$repository" -c tag.gpgSign=false tag main
expect 'a tag named main exists' yes \
  "$(git -C "$repository" rev-parse -q --verify refs/tags/main >/dev/null && echo yes || echo no)"
expect_both deny 'git push --force'
git -C "$repository" -c tag.gpgSign=false tag release
git -C "$repository" config remote.origin.push '+refs/tags/release:refs/heads/main'
expect_both deny 'git push origin release'
expect_both deny 'git push origin refs/tags/release'
expect_both allow 'git push origin release:refs/tags/release'
expect_both allow 'git push origin +release'
# tag <名前> は設定で変換されず、そのタグ自身へ送る。
expect_both allow 'git push origin tag release'
expect_both allow 'git push -f origin tag release main:feature'
expect_both deny 'git push -f origin tag release main'
expect_both deny 'git push -f origin tag release:main'
git -C "$repository" config --unset-all remote.origin.push

# ブランチが分からないときは main とみなす。
git -C "$repository" checkout -q --detach
branch=detached
expect_both deny 'git push -f'
expect_both deny 'git push -f origin "$BRANCH"'
expect_both allow 'git push -f origin HEAD:refs/heads/feature'

expect 'policy joins a command given as an array' "2 $blocked_reason" \
  "$(jq -cn '{tool_input: {command: ["git", "push", "-f", "origin", "main"]}}' |
    result_of bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'policy preserves a branch starting with # in an array' "2 $blocked_reason" \
  "$(jq -cn '{tool_input: {command: ["git", "push", "-f", "origin", "#123", "main"]}}' |
    result_of bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'policy checks a shell command given as an array' "2 $blocked_reason" \
  "$(jq -cn '{tool_input: {command: ["bash", "-lc", "git push -f origin main"]}}' |
    result_of bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'policy allows an ordinary command given as an array' "$allowed" \
  "$(jq -cn '{tool_input: {command: ["ls", "-la"]}}' | result_of bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'policy blocks input that is not JSON' '2 Blocked: hook の入力を JSON として読めません。' \
  "$(printf 'not json' | result_of bash "$hooks_dir/pre-tool-use-policy.sh")"
missing_command='2 Blocked: hook が実行するコマンドを入力から取り出せませんでした。'
expect 'policy rejects a missing command' "$missing_command" \
  "$(printf '{}' | result_of bash "$hooks_dir/pre-tool-use-policy.sh")"
for command in '""' '"  "' '[]' '[""]' 'null' '{}' '["git",false]'; do
  expect "policy rejects invalid command $command" "$missing_command" \
    "$(printf '{"tool_input":{"command":%s}}' "$command" | result_of bash "$hooks_dir/pre-tool-use-policy.sh")"
done

expect 'json decision passes on the reason for a denial' \
  "$(jq -cn --arg reason "$blocked_reason" '{decision: "deny", reason: $reason}')" \
  "$(run_json_decision "$force_push")"
expect 'json decision allows an ordinary command' allow "$(json_decision 'npm test')"
expect 'json decision ignores the user message' allow "$(json_decision 'ls' "$force_push")"

# jq がない、または動かないときも、jq を入れるコマンドは通し、git push だけを止める。
jq_required_reason='Blocked: hook の実行に jq が必要です。jq を入れてから実行してください。'
jq_required_decision='{"decision":"deny","reason":"hook の実行に jq が必要です。jq を入れてから実行してください。"}'
broken_jq_dir="$sandbox/broken-jq"
mkdir "$broken_jq_dir"
printf '#!/bin/sh\nexit 126\n' > "$broken_jq_dir/jq"
chmod +x "$broken_jq_dir/jq"
for path in /nonexistent "$broken_jq_dir"; do
  expect "policy blocks git push without a working jq ($path)" "2 $jq_required_reason" \
    "$(printf '{"tool_input":{"command":"git push origin feature"}}' |
      result_of env PATH="$path" /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
  expect "policy allows installing jq without a working jq ($path)" "$allowed" \
    "$(printf '{"tool_input":{"command":"brew install jq"}}' |
      result_of env PATH="$path" /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
  expect "json decision denies git push without a working jq ($path)" "$jq_required_decision" \
    "$(printf '{"toolCall":{"args":{"CommandLine":"git push origin feature"}}}' |
      PATH="$path" /bin/bash "$hooks_dir/pre-tool-use-json-decision.sh")"
  expect "json decision allows installing jq without a working jq ($path)" '{"decision":"allow"}' \
    "$(printf '{"toolCall":{"args":{"CommandLine":"brew install jq"}}}' |
      PATH="$path" /bin/bash "$hooks_dir/pre-tool-use-json-decision.sh")"
done
# 実行対象と同じキーが別の場所にもあっても、指定の階層だけを判定する。
expect 'policy checks the actual command after metadata without jq' "2 $jq_required_reason" \
  "$(printf '%s' '{"metadata":{"command":"pwd"},"tool_input":{"command":"git push -f origin main"}}' |
    result_of env PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'policy ignores nested tool input without jq' "$allowed" \
  "$(printf '%s' '{"metadata":[{"tool_input":{"command":"git push"}}],"tool_input":{"command":"brew install jq"}}' |
    result_of env PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'json decision checks the actual command after metadata without jq' "$jq_required_decision" \
  "$(printf '%s' '{"toolCall":{"metadata":{"args":{"CommandLine":"pwd"}},"args":{"CommandLine":"git push -f origin main"}}}' |
    PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-json-decision.sh")"
expect 'json decision ignores nested tool calls without jq' '{"decision":"allow"}' \
  "$(printf '%s' '{"metadata":{"toolCall":{"args":{"CommandLine":"git push"}}},"toolCall":{"args":{"CommandLine":"brew install jq"}}}' |
    PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-json-decision.sh")"
# パスや直前のユーザー発言にある git と push では止めない。
expect 'policy ignores git and push in the working directory without jq' "$allowed" \
  "$(printf '{"cwd":"/work/github/web-push","tool_input":{"command":"brew install jq"}}' |
    result_of env PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'policy ignores a trailing cwd without jq' "$allowed" \
  "$(printf '{"tool_input":{"command":"brew install jq"},"cwd":"/work/github/web-push"}' |
    result_of env PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'policy ignores the user message after an array without jq' "$allowed" \
  "$(printf '{"tool_input":{"command":["brew","install","jq"]},"lastUserInput":"git push"}' |
    result_of env PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
expect 'policy blocks a push in an array without jq' "2 $jq_required_reason" \
  "$(printf '{"tool_input":{"command":["git","push","origin","feature"]}}' |
    result_of env PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
for payload in '{}' '{"command":"ls"}' '{"tool_input":{"metadata":{"command":"ls"}}}' \
  '{"tool_input":{"command":"ls","command":"git push"}}' '{"tool_input":{"command":"ls"},"tool_input":{}}' \
  '{"tool_input":{"command":"\u0067it push"}}' '{"tool_input":{"command":"ls"}}{}' \
  '{"tool_input":{"command":""}}' '{"tool_input":{"command":[]}}' '{"tool_input":{"command":[""," "]}}'; do
  expect "policy rejects an invalid command payload without jq: $payload" "$missing_command" \
    "$(printf '%s' "$payload" | result_of env PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-policy.sh")"
done
for payload in '{}' '{"CommandLine":"ls"}' '{"toolCall":{"CommandLine":"ls"}}' \
  '{"toolCall":{"args":{"CommandLine":"ls"},"args":{"CommandLine":"git push"}}}' \
  '{"toolCall":{"args":{"CommandLine":""}}}'; do
  expect "json decision denies an invalid command payload without jq: $payload" \
    '{"decision":"deny","reason":"hook が実行するコマンドを入力から取り出せませんでした。"}' \
    "$(printf '%s' "$payload" | PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-json-decision.sh")"
done
expect 'json decision ignores a trailing cwd without jq' '{"decision":"allow"}' \
  "$(printf '{"toolCall":{"args":{"CommandLine":"brew install jq"}},"cwd":"/work/github/web-push"}' |
    PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-json-decision.sh")"
expect 'json decision ignores the user message without jq' '{"decision":"allow"}' \
  "$(printf '{"toolCall":{"args":{"CommandLine":"brew install jq"}},"lastUserInput":"git push"}' |
    PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-json-decision.sh")"
expect 'json decision checks a command after the user message without jq' "$jq_required_decision" \
  "$(printf '{"lastUserInput":"ok","toolCall":{"args":{"CommandLine":"git push origin feature"}}}' |
    PATH=/nonexistent /bin/bash "$hooks_dir/pre-tool-use-json-decision.sh")"

json_decision_for_payload() {
  jq -cn "$1" | bash "$hooks_dir/pre-tool-use-json-decision.sh" | jq -r .decision
}

expect 'json decision denies a payload without a command' deny "$(json_decision_for_payload '{}')"
expect 'json decision denies a renamed command field' deny \
  "$(json_decision_for_payload '{toolCall: {args: {commandLine: "ls"}}}')"
expect 'json decision denies an empty command' deny \
  "$(json_decision_for_payload '{toolCall: {args: {CommandLine: ""}}}')"
expect 'json decision denies input that is not JSON' deny \
  "$(printf 'not json' | bash "$hooks_dir/pre-tool-use-json-decision.sh" | jq -r .decision)"

repository_root="$(cd "$hooks_dir/../.." && pwd)"
expect_hook() {
  local config="$1" group="$2" event="$3" matcher="$4" root="$5" script="$6"
  local command="/usr/bin/env bash \"$root/.agents/hooks/$script\""
  expect "$config $event $matcher $script" yes "$(
    jq -se --arg group "$group" --arg event "$event" --arg matcher "$matcher" --arg command "$command" '
      length == 1 and any(.[0][$group][$event][];
        (.matcher // "") == $matcher and
        any(.hooks[]; .type == "command" and .command == $command))
    ' "$repository_root/$config" >/dev/null && echo yes || echo no
  )"
}

git_root='$(git rev-parse --show-toplevel)'
for config in .claude/settings.json .codex/hooks.json; do
  root="$git_root"
  if [ "$config" = .claude/settings.json ]; then root='$CLAUDE_PROJECT_DIR'; fi
  expect_hook "$config" hooks PreToolUse '^Bash$' "$root" pre-tool-use-policy.sh
  expect_hook "$config" hooks Stop '' "$root" stop-verify.sh
done
expect_hook .agents/hooks.json command-policy PreToolUse run_command "$git_root" pre-tool-use-json-decision.sh

for config in .claude/settings.json .codex/hooks.json .agents/hooks.json; do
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
