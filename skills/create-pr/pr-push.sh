#!/bin/sh
# @ を push し、PR を作るか本文を直す。create-pr と update-pr から呼ぶ。
# 使い方: pr-push.sh [-C <ワークスペース>] [-r <revset>] <ブランチ名> <タイトル> <本文のファイル> [ベースのブランチ（既定 main）]
# -C: jj と gh を、このワークスペースで動かす。省けばカレントディレクトリ
# -r: @ の代わりに push するリビジョン（1つに決まる revset）。省けば @
# .git の無い jj のワークスペース（scratchpad に作ったものなど）では、GH_REPO を jj の origin から決める
#
# - ブランチが origin に無ければ jj git push --named <ブランチ>=<リビジョン>、あれば移して push する
# - そのブランチの PR が無ければ gh pr create、あれば gh pr edit
# - 最後に pr-summary.sh で PR の状態を出す
# 本文とタイトルを書くのはモデル。このスクリプトは、どちらの手順を踏むかを決めて実行するだけ
set -eu

here=$(cd "$(dirname "$0")" && pwd)
revset=@
workspace=
while getopts C:r: opt; do
  case $opt in
    C) workspace=$OPTARG ;;
    r) revset=$OPTARG ;;
    *) echo "pr-push.sh: 使い方: pr-push.sh [-C <ワークスペース>] [-r <revset>] <ブランチ名> <タイトル> <本文のファイル> [ベース]" >&2; exit 2 ;;
  esac
done
shift $((OPTIND - 1))
branch=${1:?pr-push.sh: ブランチ名を渡す}
title=${2:?pr-push.sh: タイトルを渡す}
body=${3:?pr-push.sh: 本文のファイルを渡す}
base=${4:-main}

# WHY -C と GH_REPO をここで決める: 呼ぶ側が cd と GH_REPO を複合コマンドで前に付けて回避していた（2026-12、retro cm7s3e）
if [ -n "$workspace" ]; then
  cd "$workspace" || { echo "pr-push.sh: -C のワークスペースに入れない: $workspace" >&2; exit 2; }
fi
# WHY .git があるときは決めない: gh は remote が複数あると upstream を優先するなど自分で選ぶ。origin で上書きすると fork の流れを壊す
if [ -z "${GH_REPO:-}" ] && ! git rev-parse --git-dir >/dev/null 2>&1; then
  origin=$(jj git remote list | awk '$1 == "origin" { print $2 }')
  if [ -z "$origin" ]; then
    echo "pr-push.sh: .git が無く、jj に origin の remote も無い。GH_REPO=<owner/repo> を付けて呼ぶ" >&2
    exit 2
  fi
  GH_REPO=$(printf '%s\n' "$origin" | sed -E 's#^(ssh://)?git@##; s#^https://##; s#:#/#; s#\.git$##')
  export GH_REPO
  echo "== GitHub のリポジトリ: ${GH_REPO}（.git が無いので jj の origin から決めた）"
fi

case $branch in
  release/*) echo "pr-push.sh: release/ は trunk 用の名前。feat/、fix/、docs/、chore/、hotfix/ から選ぶ" >&2; exit 2 ;;
esac
# WHY 先に確かめる: --body-file はファイルが無いと gh がエラーにするが、空のファイルは空の本文で通る
if [ ! -s "$body" ]; then
  echo "pr-push.sh: 本文のファイルが無いか空: $body" >&2
  exit 2
fi
# push するリビジョンはここで1つに決め、以降は rev だけを使う
# WHY change_id: 作業コピーの @ は jj のコマンドごとに snapshot され commit_id が変わるため
if ! ids=$(jj log -r "$revset" --no-graph -T 'change_id ++ "\n"' 2>&1); then
  echo "pr-push.sh: -r の revset を解決できない: $revset" >&2
  echo "$ids" >&2
  exit 2
fi
count=$(printf '%s\n' "$ids" | grep -c . || true)
if [ "$count" -ne 1 ]; then
  echo "pr-push.sh: -r の revset が1つのリビジョンに決まらない（$count 個）: $revset" >&2
  exit 2
fi
rev=$ids
if [ -z "$(jj log -r "$rev" --no-graph -T description)" ]; then
  echo "pr-push.sh: $revset に説明が無い。jj desc -m で書いてから呼ぶ" >&2
  exit 2
fi

jj git fetch

# push されるファイルを見せる。PR に属さないファイルが混ざっていないかは、呼んだ側が見る
if jj log -r "$branch@origin" --no-graph -T 'commit_id' >/dev/null 2>&1; then
  echo "== $branch@origin からの差分"
  jj diff --from "$branch@origin" --to "$rev" --stat
  if [ -z "$(jj diff --from "$branch@origin" --to "$rev" --summary)" ]; then
    echo "pr-push.sh: origin と中身が同じなので push しない（CI を走り直させないため）"
  else
    jj bookmark set "$branch" -r "$rev"
    jj git push --bookmark "$branch"
  fi
else
  echo "== $base@origin からの差分"
  jj diff --from "$base@origin" --to "$rev" --stat
  jj git push --named "$branch=$rev"
fi

# PR の有無で、作るか直すかを分ける
number=$(gh pr list --head "$branch" --state open --json number --jq '.[0].number // empty')
if [ -n "$number" ]; then
  gh pr edit "$number" --title "$title" --body-file "$body" >/dev/null
  # 本文が空で上書きされていないかを確かめる
  if [ -z "$(gh pr view "$number" --json body --jq .body)" ]; then
    echo "pr-push.sh: PR #$number の本文が空になった。$body を確かめて gh pr edit し直す" >&2
    exit 1
  fi
else
  gh pr create --base "$base" --head "$branch" --title "$title" --body-file "$body" >/dev/null
fi

"$here/pr-summary.sh" "$branch"
