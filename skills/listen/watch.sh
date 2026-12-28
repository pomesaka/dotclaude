#!/bin/sh
# Monitor の中身。60 秒ごとに、前に出した後に書かれた行を 1 行ずつ短くして出す。
# 使い方: watch.sh <出力のフォルダ>
# 出したところまでは <出力のフォルダ>/watch.last に書く。Monitor が 30 分で切れたら、同じコマンドで立て直すと続きから出す。
# WHY 位置を行で出さない: 新しい発言の無い区切りでも Monitor の知らせが届き、そのたびにターンが開いた（2026-12、retro c32g3o）。
# 新しい行の無い区切りでは何も出さない
set -u

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

dir=${1:?watch.sh: 出力のフォルダを渡す}
[ -d "$dir/events" ] || { echo "watch.sh: $dir/events が無い" >&2; exit 1; }

warned=
# WHY sleep 60: 1 分ぶんの行を 1 回の知らせにまとめる。pomesaka はリアルタイム性を求めていない
while :; do
  sleep 60
  print_new "$dir"
  # 遅れは、しきい値を超えたときに 1 回だけ知らせる。下がったら、次に超えたときにまた知らせる
  lag=$(lag_seconds "$dir")
  if [ -n "$lag" ] && [ "$lag" -ge "$LAG_LIMIT" ]; then
    [ -n "$warned" ] || lag_message "$dir" "$lag"
    warned=1
  else
    warned=
  fi
done
