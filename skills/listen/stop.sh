#!/bin/sh
# xlisten を止め、溜まった音声を文字にし終えるまで待ち、watch.sh がまだ出していない行を出す。
# 使い方: stop.sh <出力のフォルダ>
# 終わりのコード: 0 は止まって最後の行まで出した、3 は待ちきれず処理が続いている（もう一度実行して待つ）、1 は止められない
# WHY 終わるまで「止めた」と言わない: SIGTERM の後も xlisten は溜まった音声を文字にし続ける。「止めた」を見て
# 文字起こしがそろったと読み、議事録を書き始めたことがある（2026-12、retro cureup）
set -u

here=$(cd "$(dirname "$0")" && pwd)
. "$here/lib.sh"

dir=${1:?stop.sh: 出力のフォルダを渡す}
pid_file=$dir/xlisten.pid
# 1 回に待つ秒数。読み込み時のコマンドと Bash の呼び出しの時間の上限より短くする
wait_seconds=90

status=0
if [ -f "$pid_file" ]; then
  pid=$(cat "$pid_file")
  # 名前の一致で止めない。PID ファイルの PID が xlisten listen であることを確かめる
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "PID ${pid} はもう終わっている（xlisten.pid が残っている。途中で落ちたなら、最後の行は書かれていない）"
  elif ps -p "$pid" -o command= 2>/dev/null | grep -q "xlisten listen"; then
    # 2 回目の実行でも送ってよい。xlisten は止める印を立て直すだけ
    kill "$pid"
    i=0
    while kill -0 "$pid" 2>/dev/null && [ "$i" -lt $((wait_seconds * 2)) ]; do
      sleep 0.5
      i=$((i + 1))
    done
    if kill -0 "$pid" 2>/dev/null; then
      lag=$(lag_seconds "$dir")
      echo "まだ止まっていない: xlisten（PID ${pid}）が溜まった音声を文字にしている。最後の行は話し終わりから約 ${lag:-?} 秒遅れ。文字起こしはそろっていない。$here/stop.sh $dir をもう一度実行して待つ"
      status=3
    else
      echo "止めた（PID ${pid}）。最後の行まで書き終えた"
    fi
  else
    echo "PID $pid は xlisten listen ではない。止めていない" >&2
    exit 1
  fi
else
  echo "xlisten.pid が無い。もう止まっている"
fi

# WHY: Monitor は 60 秒ごとにまとめて渡すので、止めた時点で最後の 1 分ぶんが届いていない
print_new "$dir"
exit "$status"
