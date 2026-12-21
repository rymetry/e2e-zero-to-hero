#!/usr/bin/env bash
# Antigravity は終了コードではなく標準出力の JSON で可否を受け取る。
set -uo pipefail

# jq の導入前でも共通の判定を呼べるよう、外部コマンドを使わずにパスを求める。
case "$0" in
  */*) hooks_dir=${0%/*} ;;
  *) hooks_dir=. ;;
esac
source "$hooks_dir/pre-tool-use-policy.sh" --json-decision
