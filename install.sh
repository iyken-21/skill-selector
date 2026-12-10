#!/usr/bin/env bash
# skill/ を ~/.claude/skills/skill-selector にリンクし、全プロジェクトから使えるようにする。
# リンクなので、このリポジトリでカタログを直せば即座に全プロジェクトへ反映される。
set -euo pipefail

src="$(cd "$(dirname "$0")" && pwd)/skill"
dest="$HOME/.claude/skills/skill-selector"

if [ -L "$dest" ]; then
  ln -sfn "$src" "$dest"
elif [ -e "$dest" ]; then
  echo "既に $dest があります（リンクではありません）。中身を確認して退避してから再実行してください。" >&2
  exit 1
else
  ln -s "$src" "$dest"
fi

echo "linked: $dest -> $src"
