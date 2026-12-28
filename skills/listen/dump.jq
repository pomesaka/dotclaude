# dump.sh が使う。events/ の 1 行を、議事録を書くときに読む「時刻  話し手: 本文」の 1 行にする
def clock: . / 1000 | floor | strflocaltime("%H:%M:%S");
# whisper が無音や雑音から書く決まり文句。句読点と空白を除いて比べる
def boilerplate: gsub("[\\s。、！!.]"; "") | IN("ご視聴ありがとうございました");
if .type == "speech" then
  if (.text | boilerplate) then empty
  else "\(.start_ms | clock)  \(.from)\(if .speaker then " " + .speaker else "" end): \(.text)"
  end
elif .type == "note" then "\(if .at then (.at | clock) else "--:--:--" end)  note: \(.text)"
elif .type == "error" then "\(if .at then (.at | clock) else "--:--:--" end)  error: \(.message)"
else empty
end
