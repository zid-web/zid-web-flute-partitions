#!/bin/bash
# Ouvre l'application Mac construite, appuie sur ses vrais boutons et regarde si elle joue du son.
#   bash bench/essai-mac.sh chemin/vers/Application.app
app="$1"
mkdir -p essai
sw_vers; uname -m
name=$(defaults read "$PWD/${app#$PWD/}/Contents/Info" CFBundleExecutable 2>/dev/null || defaults read "$app/Contents/Info" CFBundleExecutable)
system_profiler SPAudioDataType | head -20
open "$app"
sleep 15
pid=$(pgrep -x "$name" | head -1)
echo "processus $name : ${pid:-ABSENT}"
[ -n "$pid" ] || exit 1
screencapture -x essai/1-ouverture.png

press() { # appuie sur le premier bouton dont le nom contient $1
  osascript - "$pid" "$1" <<'FIN'
on run argv
  set wanted to item 2 of argv
  tell application "System Events"
    set p to first process whose unix id is ((item 1 of argv) as integer)
    set frontmost of p to true
    repeat with e in (entire contents of window 1 of p)
      try
        if role of e is "AXButton" then
          set t to ""
          try
            set t to t & (name of e as text)
          end try
          try
            set t to t & " " & (description of e as text)
          end try
          if t contains wanted then
            perform action "AXPress" of e
            return "appuyé : " & t
          end if
        end if
      end try
    end repeat
  end tell
  return "introuvable : " & wanted
end run
FIN
}
audio() { echo "-- $1"; pmset -g assertions | grep -i "audio" || echo "aucun son en cours"; }

audio "avant"
press "Menuet"; sleep 6
screencapture -x essai/2-partition.png
press "Écouter"; sleep 8
audio "pendant la lecture"
screencapture -x essai/3-lecture.png
ps -o pid,%cpu,rss,etime,comm -p "$pid"
ps -axo pid,%cpu,rss,comm | grep -i "WebKit.WebContent\|WebKit.GPU" | grep -v grep
press "Stop"; sleep 3
audio "après l'arrêt"
pgrep -x "$name" > /dev/null && echo "toujours ouverte : oui" || { echo "PLANTÉE"; exit 1; }
ls ~/Library/Logs/DiagnosticReports 2>/dev/null | grep -i "$name" && echo "rapport de plantage trouvé" || echo "aucun rapport de plantage"
