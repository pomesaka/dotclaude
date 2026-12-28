# watch.sh と stop.sh が読む関数。どこまで出したか、どれだけ遅れているかを、この 1 か所で決める。
# 使い方: . "$here/lib.sh"（here はスキルのフォルダ）

# 会議中に読む行の遅れがこれを超えたら知らせる（秒）。会議中に数分前の発言しか読めないと、相談の相手にならない
LAG_LIMIT=60

# events/ のうち、<フォルダ>/watch.last より後のファイルの行を短くして出し、watch.last を進める。
# 書きかけのファイル（中身の無いもの）の手前で止める
print_new() {
  _dir=$1
  _last=$(cat "$_dir/watch.last" 2>/dev/null)
  _last=${_last:-0}
  for _f in "$_dir"/events/[0-9]*.jsonl; do
    [ -e "$_f" ] || continue
    _n=$(basename "$_f" .jsonl)
    [ "$_n" -gt "$_last" ] || continue
    [ -s "$_f" ] || break
    jq -r -f "$here/line.jq" "$_f"
    _last=$_n
    echo "$_last" > "$_dir/watch.last"
  done
}

# xlisten のログの最後の「line N s after it ended」の N（整数の秒）。まだ無ければ空
lag_seconds() {
  tail -n 50 "$1/xlisten.log" 2>/dev/null | grep 'after it ended' | tail -n 1 | sed -n 's/.*line \([0-9]*\)[.0-9]*s after it ended.*/\1/p'
}

# 遅れの知らせを、line.jq の error の行と同じ形で出す
lag_message() {
  _hint=
  if tail -n 50 "$1/xlisten.log" 2>/dev/null | grep 'after it ended' | tail -n 1 | grep -q 'RE-USE'; then
    _hint="。マイクの音を強める処理（RE-USE）が重い。$here/start.sh <mic|web> --no-enhance で起動すると切れる（止めると、溜まった音声を文字にし終えるまで待つ）"
  fi
  echo "error  文字起こしが、話し終わりから約 $2 秒遅れている。いま届く行は $2 秒ほど前の発言$_hint"
}
