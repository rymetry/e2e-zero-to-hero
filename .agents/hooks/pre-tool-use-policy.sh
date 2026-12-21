#!/usr/bin/env bash
# エージェントが普通に書く main への force push を、実行前に止める。
# 意図して回避する書き方(エイリアス、eval、変数の展開など)は追わない。最後の守りは GitHub のブランチ保護に任せる。
set -uo pipefail

field=command
if [ "${1:-}" = --json-decision ]; then field=CommandLine; fi

allow() {
  if [ "$field" = CommandLine ]; then echo '{"decision":"allow"}'; fi
  exit 0
}

# JSON に埋め込む理由は固定文に限り、入力やコマンド出力を含めない。
deny() {
  if [ "$field" = CommandLine ]; then
    printf '{"decision":"deny","reason":"%s"}\n' "$1"
    exit 0
  fi
  echo "Blocked: ${1#Blocked: }" >&2
  exit 2
}

missing_command='hook が実行するコマンドを入力から取り出せませんでした。'
IFS= read -r -d '' input || true

# Antigravity では個別の指定があれば既定の cwd より優先する。
# 改行を含むコマンドと作業場所を一度に取り出すため、NUL で区切る。
if ! { IFS= read -r -d '' cwd && IFS= read -r -d '' command_line; } < <(
  jq -js --arg field "$field" '
    select(length == 1) | .[0] |
    (if $field == "CommandLine" then
       (.toolCall.args.Cwd | select(. != "")) // .cwd
     else .cwd end // ".") as $cwd |
    (if $field == "CommandLine" then .toolCall.args.CommandLine
     else .tool_input.command |
       if type == "array" and all(.[]; type == "string") then
         if any(.[]; test("\\S")) then @sh else "" end
       else . end
     end) |
    $cwd, "\u0000", (if type == "string" then gsub("\\\\\n"; " ") else "" end), "\u0000"
  ' <<<"$input" 2>/dev/null
); then
  if jq -n 1 >/dev/null 2>&1; then
    deny 'hook の入力を JSON として読めません。'
  fi

  # jq の導入前は Bash だけで指定の階層をたどる。キーが重複する場合や読めない形式は拒否する。
  string='"([^"\\[:cntrl:]]|\\(["\\/bfnrt]|u[[:xdigit:]]{4}))*"'
  scalar="$string|null|true|false|-?(0|[1-9][0-9]*)([.][0-9]+)?([Ee][+-]?[0-9]+)?"
  array="\\[[[:space:]]*($string([[:space:]]*,[[:space:]]*$string)*)?[[:space:]]*\\]"
  value="$string"
  if [ "$field" = command ]; then value="$string|$array"; fi

  take() {
    local pattern="^[[:space:]]*($1)[[:space:]]*"
    [[ $input =~ $pattern ]] || return 1
    input=${input:${#BASH_REMATCH[0]}}
  }

  # 引数は残りのキー。対象外のオブジェクトや配列は引数なしで読み飛ばす。
  read_container() {
    local key= seen=0 end='\}'
    if [ "$#" -eq 0 ] && take '\['; then
      end='\]'
    else
      take '\{' || deny "$missing_command"
    fi
    if take "$end"; then return; fi
    while true; do
      if [ "$end" = '\}' ]; then
        take '"([^"\\[:cntrl:]]*)"[[:space:]]*:' || deny "$missing_command"
        key=${BASH_REMATCH[2]}
      fi
      if [ "$#" -gt 0 ] && [ "$key" = "$1" ]; then
        [ "$seen" = 0 ] || deny "$missing_command"
        seen=1
        if [ "$#" -gt 1 ]; then
          read_container "${@:2}"
        else
          take "$value" || deny "$missing_command"
          command_line=${BASH_REMATCH[1]}
        fi
      elif [[ $input == '{'* || $input == '['* ]]; then
        read_container
      else
        take "$scalar" || deny "$missing_command"
      fi
      if take "$end"; then return; fi
      take ',' || deny "$missing_command"
    done
  }

  command_line=
  if [ "$field" = command ]; then
    read_container tool_input command
  else
    read_container toolCall args CommandLine
  fi
  # Unicode エスケープを含むコマンドは jq なしでは判定しない。
  [[ -z $input && $command_line != *'\u'* ]] || deny "$missing_command"
  empty='^([][",[:space:]]|\\[ntr])*$'
  if [[ $command_line =~ $empty ]]; then deny "$missing_command"; fi
  if [[ $command_line == *git*push* ]]; then
    deny 'hook の実行に jq が必要です。jq を入れてから実行してください。'
  fi
  allow
fi

[[ $command_line =~ [^[:space:]] ]] || deny "$missing_command"
unquoted=${command_line//\"/}
[[ ${unquoted//\'/} == *git*push* ]] || allow

branch_changed=0
split_reason='Blocked: ブランチ切り替え後の宛先を確認できません。切り替えと force push を別々に実行してください。'

excluded() {
  local ref="$1" settings="$2" spec src key part sources=()
  while IFS= read -r spec; do
    spec=${spec#+}
    case "$spec" in
      ''|^*) continue ;;
      :) sources+=("$ref"); continue ;;
    esac
    src=${spec%:*}
    if [[ $src == *'*'* ]]; then
      key=$src
      if [[ $spec == *:?* ]]; then key=${spec##*:}; fi
      [[ $ref == $key ]] || continue
      part=${ref#"${key%%\**}"}
      part=${part%"${key#*\*}"}
      sources+=("${src/\*/$part}")
    elif [[ $ref == "$src" ]]; then
      sources+=("$src")
    fi
  done <<<"$settings"
  (( ${#sources[@]} )) || return 1
  while IFS= read -r spec; do
    [[ $spec == ^* ]] || continue
    for src in "${sources[@]}"; do
      if [[ $src == ${spec#^} ]]; then return 0; fi
    done
  done <<<"$settings"
  return 1
}

# 送信元だけが指定された場合、Git は完全な参照名で最初に一致する設定を使う。
map_source() {
  local word="$1" settings="$2" mode="$3" ref spec src dst part branch upstream remote_name
  case "$word" in
    refs/*) ref=$word ;;
    heads/*|tags/*) ref="refs/$word" ;;
    *)
      ref="refs/heads/$word"
      if [[ -n $settings ]] && git -C "$cwd" show-ref --verify --quiet "refs/tags/$word"; then
        ref="refs/tags/$word"
      fi ;;
  esac
  if excluded "$ref" "$settings"; then settings=; fi
  while IFS= read -r spec; do
    [[ $spec == *:* && $spec != : && $spec != +: ]] || continue
    src=${spec#+}
    src=${src%:*}
    [[ $ref == $src ]] || continue
    dst=${spec##*:}
    if [[ $src == *'*'* ]]; then
      part=${ref#"${src%%\**}"}
      part=${part%"${src#*\*}"}
      dst=${dst/\*/$part}
    fi
    if [[ $spec == +* ]]; then dst="+$dst"; fi
    printf '%s\n' "$dst"
    return
  done <<<"$settings"

  if [[ $mode == upstream || $mode == tracking ]] && [[ $ref == refs/heads/* ]]; then
    # Git は追跡先が一つに決まる場合だけ、指定されたブランチの宛先を変更する。
    branch=${ref#refs/heads/}
    remote_name="$("${query[@]}" config --get --default '' "branch.$branch.remote")" || return 1
    upstream="$("${query[@]}" config --get-all "branch.$branch.merge")" || [ "$?" = 1 ] || return 1
    if [[ -n $remote_name && -n $upstream && $upstream != *$'\n'* ]]; then
      word=$upstream
    fi
  fi
  printf '%s\n' "$word"
}

# check_command の refspecs を、コマンドで省略された宛先と強制指定を補った形にする。
resolve_refspecs() {
  local remote="$1" force="$2" bulk="$3" branch= key settings mode= remotes mirror i word
  local sources=()
  if (( ${#refspecs[@]} )); then
    for i in "${!refspecs[@]}"; do
      case "${refspecs[i]}" in *:*|+*|^*|HEAD|@|*'$'*|*'*'*) continue ;; esac
      sources+=("$i")
    done
    (( ${#sources[@]} )) || return 0
  fi
  if [ -z "$remote" ]; then
    branch="$(git -C "$cwd" branch --show-current)" || return 1
    for key in "branch.$branch.pushRemote" remote.pushDefault "branch.$branch.remote"; do
      remote="$("${query[@]}" config --get --default '' "$key")" || return 1
      [ -z "$remote" ] || break
    done
    if [ -z "$remote" ]; then
      remotes="$("${query[@]}" remote)" || return 1
      case "$remotes" in ''|*$'\n'*) remote=origin ;; *) remote="$remotes" ;; esac
    fi
  fi

  if [ "${#refspecs[@]}" = 0 ]; then
    mirror="$("${query[@]}" config --type=bool --get --default false "remote.$remote.mirror")" || return 1
    # mirror 設定は --all や --tags と併用しても他の参照を上書き・削除する。
    if [ "$mirror" = true ]; then refspecs=('+refs/*'); return; fi
    if [ -n "$bulk" ]; then refspecs=("$bulk"); return; fi
  fi
  settings="$("${query[@]}" config --get-all "remote.$remote.push")" || [ "$?" = 1 ] || return 1
  if [[ -n $settings && ${#refspecs[@]} == 0 ]]; then
    while IFS= read -r word; do refspecs+=("$word"); done <<<"$settings"
    return
  fi
  if [ "$force" = 1 ]; then
    mode="$("${query[@]}" config --get --default simple push.default)" || return 1
  fi
  if [ "${#refspecs[@]}" = 0 ]; then
    case "$mode" in
      matching) refspecs=(:) ;;
      upstream|tracking)
        branch="${branch:-$(git -C "$cwd" branch --show-current)}"
        [ -n "$branch" ] || return 1
        refspecs=("$("${query[@]}" config --get --default HEAD "branch.$branch.merge")") || return 1 ;;
      *) refspecs=(HEAD) ;;
    esac
    return
  fi

  for i in "${sources[@]}"; do
    refspecs[i]="$(map_source "${refspecs[i]}" "$settings" "$mode")" || return 1
  done
}

# 切り替え先の pushRemote は現在のブランチからは分からない。
may_force_after_switch() {
  local mirrors
  "${query[@]}" config --get-regexp '^remote\..*\.push$' '^[+]' >/dev/null && return 0
  [ "$?" = 1 ] || return 0
  if mirrors="$("${query[@]}" config --type=bool --get-regexp '^remote\..*\.mirror$')"; then
    [[ $mirrors$'\n' == *' true'$'\n'* ]]
  else
    [ "$?" != 1 ]
  fi
}

check_command() {
  local state=start force=0 delete=0 tags=0 remote= repo_option= bulk= word destination current_branch= i
  local refspecs=() query=(git -C "$cwd")
  for word in "$@"; do
    case "$state" in
      start)
        case "${word##*/}" in
          git) state=git ;;
          sh|bash|zsh) state=shell ;;
        esac
        ;;
      shell)
        case "$word" in --*) ;; -*c*) state=script ;; esac
        ;;
      script)
        [ "$word" = -- ] && continue
        check_line <<<"$word"
        return ;;
      git)
        case "$word" in
          -C) state=git_option_value ;;
          -c) state=git_config ;;
          -*) ;;
          push) state=push ;;
          switch|checkout) branch_changed=1; return ;;
          # コミットメッセージなど、push 以外のサブコマンドの引数は判定しない。
          *) return ;;
        esac
        ;;
      git_config)
        # Git の設定名は大文字小文字を区別しない。
        shopt -s nocasematch
        case "$word" in
          push.default=*|remote.*.push=*|remote.*.mirror=*|remote.*.mirror|remote.pushdefault=*|branch.*.remote=*|branch.*.pushremote=*|branch.*.merge=*)
            query+=(-c "$word") ;;
        esac
        shopt -u nocasematch
        state=git
        ;;
      git_option_value) state=git ;;
      repo_value) repo_option="$word"; state=push ;;
      push_option_value) state=push ;;
      push|push_positionals)
        if [[ $state == push_positionals || $word != -?* ]]; then
          # 最初の位置引数はリモートで、refspec はその後に続く。
          if [ -z "$remote" ]; then remote="$word"; else refspecs+=("$word"); fi
          continue
        fi
        case "$word" in
          --|--end-of-options) state=push_positionals ;;
          --force-if-includes) ;;
          --force-with-lease=*)
            # 参照名付きの lease は他の宛先を強制更新しない。
            destination=${word#*=}
            case "${destination%%:*}" in main|heads/main|refs/heads/main|*\$*) force=1 ;; esac
            ;;
          --force*) force=1 ;;
          # --mirror は force なしでも上書きする。
          --all|--branches) bulk='refs/heads/*' ;;
          --mirror) refspecs+=('+refs/*') ;;
          --tags) tags=1 ;;
          --no-ta|--no-tag|--no-tags) tags=0 ;;
          --de|--del|--dele|--delet|--delete) delete=1 ;;
          --no-de|--no-del|--no-dele|--no-delet|--no-delete) delete=0 ;;
          --rep|--repo) state=repo_value ;;
          --rep=*|--repo=*) repo_option="${word#*=}" ;;
          # 一意な省略形から完全な名前まで、=値 が付かないときだけ次の引数を読む。
          --pu*)   [[ --push-option == "$word"* ]] && state=push_option_value ;;
          --recu*) [[ --recurse-submodules == "$word"* ]] && state=push_option_value ;;
          --rece*) [[ --receive-pack == "$word"* ]] && state=push_option_value ;;
          --e*)    [[ --exec == "$word"* ]] && state=push_option_value ;;
          --*) ;;
          # -fo は次の引数を、-ofoo は foo を push オプションの値にする。
          -*)
            case "${word%%o*}" in *f*) force=1 ;; esac
            case "${word%%o*}" in *d*) delete=1 ;; esac
            if [ -z "${word#*o}" ]; then state=push_option_value; fi
            ;;
        esac
        ;;
    esac
  done

  [[ $state == push || $state == push_positionals ]] || return
  remote=${remote:-$repo_option}
  # --tags は最後の指定で決まる。--all と併用すると Git が止めるので、--all を優先する。
  if [[ $tags == 1 && -z $bulk ]]; then bulk='refs/tags/*'; fi
  # tag と直後の名前は、設定で変換されない一つのタグにまとめる。--delete ではブランチ名もそのまま削除先にする。
  for i in "${!refspecs[@]}"; do
    case "${refspecs[i]}" in
      tag)
        [[ -n ${refspecs[i+1]-} ]] || break
        unset 'refspecs[i]'
        word="refs/tags/${refspecs[i+1]}"
        if [ "$delete" = 1 ]; then
          word=":$word"
        elif [[ $word != *:* ]]; then
          word="$word:$word"
        fi
        refspecs[i+1]=$word ;;
      *:*) ;;
      *) if [ "$delete" = 1 ]; then refspecs[i]=":${refspecs[i]}"; fi ;;
    esac
  done
  if [[ $branch_changed == 1 && ${#refspecs[@]} == 0 ]]; then
    if [[ $force == 1 && -z $bulk ]] || { [ -z "$remote" ] && may_force_after_switch 2>/dev/null; }; then
      deny "$split_reason"
    fi
  fi
  resolve_refspecs "$remote" "$force" "$bulk" 2>/dev/null ||
    deny 'Git の送信先を確認できません。リモートと宛先を明示してください。'

  # 除外は指定順に関係なく、送信先の完全な参照名に対して適用される。
  for word in "${refspecs[@]}"; do
    if [[ $word == ^* && refs/heads/main == ${word#^} ]]; then return; fi
  done

  # --force はすべての refspec に、先頭の + はその refspec だけに効く。
  for word in "${refspecs[@]}"; do
    [[ $force == 1 || $word == +* ]] || continue
    word="${word#+}"
    destination="${word##*:}"
    # : はリモートにも同名のブランチがあるものを一括で送る。
    if [ "$word" = : ]; then destination='*'; fi
    case "$destination" in
      HEAD|@|*\$*)
        if [ "$branch_changed" = 1 ]; then
          deny "$split_reason"
        fi
        # 同名のタグがあると symbolic-ref --short は heads/main になる。ブランチが不明なら main とみなす。
        current_branch="${current_branch:-$(git -C "$cwd" branch --show-current 2>/dev/null)}"
        destination="${current_branch:-main}"
        ;;
    esac
    if [[ refs/heads/main == $destination || heads/main == $destination || main == $destination ]]; then
      deny 'Blocked: force push to main is not allowed.'
    fi
  done
}

# 引用符内の空白や # は引数の一部。コマンドを評価せずに単語の境界だけを読む。
check_line() {
  local word quote= ch redirect= args=() end="${1-}"
  while IFS= read -r -n 1 ch; do
    # コマンド置換は内側を検査してから、元の引数の続きに戻る。
    if [[ $quote != "'" ]]; then
      if [[ $ch == '(' && ${word-} == *'$' ]]; then check_line ')'; continue; fi
      if [[ $ch == '`' && $end != '`' ]]; then word+='$'; check_line '`'; continue; fi
    fi
    if [[ -n $quote && -n $ch ]]; then
      if [ "$ch" = "$quote" ]; then quote=; continue; fi
      if [[ $quote == "'" || $ch != '\' ]]; then word+="$ch"; continue; fi
    fi
    case "$ch" in
      "'"|'"') quote="$ch"; word=${word-}; continue ;;
      '\') IFS= read -r -n 1 ch; word+="$ch"; continue ;;
      '#')
        if [[ ${word+x} ]]; then word+="$ch"; continue; fi
        IFS= read -r _ ;;
      '>'|'<')
        # 2>&1 や > file などのリダイレクト先は refspec に含めない。
        if [[ ${word-} == *[!0-9]* ]]; then args+=("$word"); fi
        unset word; redirect=1; continue ;;
      '&') if [[ $redirect && ! ${word+x} ]]; then word+="$ch"; continue; fi ;;
      ''|'|'|';'|'('|')'|'`'|[[:space:]]) ;;
      *) word+="$ch"; continue ;;
    esac
    if [[ ${word+x} ]]; then
      if [[ ! $redirect ]]; then args+=("$word"); fi
      unset word; redirect=
    fi
    [[ $ch == [[:space:]] ]] && continue
    if (( ${#args[@]} )); then
      check_command "${args[@]}"
    fi
    [[ -n $end && $ch == "$end" ]] && return
    args=()
    quote= redirect=
  done
}

check_line <<<"$command_line"
allow
