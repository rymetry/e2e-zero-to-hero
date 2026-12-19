#!/usr/bin/env bash
set -uo pipefail

IFS= read -r -d '' input || true

case "$input" in
  *gh*pr*create*) ;;
  *) exit 0 ;;
esac

jq -n 1 >/dev/null 2>&1 || exit 0

command_line="$(jq -r '[.tool_input.command // empty] | flatten | join(" ") | gsub("\\\\\n"; " ")' <<<"$input" 2>/dev/null)" || exit 0

is_gh_pr_create() {
  local state=start word
  for word in "$@"; do
    case "$state" in
      start)
        case "$word" in
          gh|*/gh) state=gh ;;
          *=*) ;;
          *) return 1 ;;
        esac
        ;;
      gh)
        case "$word" in
          pr) state=pr ;;
          -h|--help|help) return 1 ;;
          -*) ;;
          *) return 1 ;;
        esac
        ;;
      pr)
        case "$word" in
          create) state=create_args ;;
          -h|--help|help) return 1 ;;
          -*) ;;
          *) return 1 ;;
        esac
        ;;
      create_args)
        case "$word" in
          -h|--help) return 1 ;;
        esac
        ;;
    esac
  done
  [ "$state" = create_args ]
}

while IFS= read -r simple_command; do
  IFS=' ' read -r -a words <<<"$simple_command"
  if [ "${#words[@]}" -gt 0 ] && is_gh_pr_create "${words[@]}"; then
    printf '%s\n' '{"systemMessage":"PR 本文または作成後のコメントに、差分検証記録を含めてください。記録済みの場合は追加投稿不要です。"}'
    exit 0
  fi
done < <(
  printf '%s\n' "$command_line" | tr -d "\"'" | tr ';&|()`' '\n'
)

exit 0
