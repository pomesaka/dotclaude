#!/bin/sh
# 議事録を書くための文字起こしの全文を、時刻と話者を付けて出す。
# 使い方: dump.sh <出力のフォルダ> [<出力のフォルダ>…]
# 起動し直してフォルダが分かれた会議は、古い順に並べて渡す。xlisten が止まる前に呼ぶと、そこまでの行しか出ない
# 時刻は手元の時計（TZ）で、話し始めの時刻。whisper が無音から書く決まり文句と、reader の行は出さない
set -u

here=$(cd "$(dirname "$0")" && pwd)
[ "$#" -gt 0 ] || { echo "使い方: dump.sh <出力のフォルダ>…" >&2; exit 2; }

for dir; do
  [ -d "$dir/events" ] || { echo "dump.sh: $dir/events が無い" >&2; exit 2; }
  if [ -f "$dir/xlisten.pid" ] && kill -0 "$(cat "$dir/xlisten.pid")" 2>/dev/null; then
    echo "dump.sh: $dir の xlisten はまだ動いている。止めて文字にし終えるまでの行は出ない（stop.sh で止める）" >&2
  fi
done
for dir; do
  for f in "$dir"/events/[0-9]*.jsonl; do
    [ -s "$f" ] && cat "$f"
  done
done | jq -r -f "$here/dump.jq"
