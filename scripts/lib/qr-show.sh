#!/usr/bin/env bash
# Show an ADDRESS as a QR code a phone can scan. Never pass a secret here (docs/decisions.md, 2026-12-20).
#   qr-show.sh <url>
# On the machine's own screen (a Linux text console, tty1..tty63) the Debian font cannot draw the block characters well, and a text QR comes out
# inverted, so it makes a black-on-white picture with the address printed under it and shows it with fbi (press q or Esc to close it).
# Anywhere else (ssh, tmux, a terminal window) it prints the text QR. Missing tools or any failure: it says nothing and returns 0 (the address
# is printed as text by the caller anyway).
url=${1:-}
[[ -n $url ]] || exit 0
command -v qrencode >/dev/null 2>&1 || exit 0

vt=$(ps -o tty= -p $$ 2>/dev/null | tr -d ' ')   # the controlling terminal, even when stdin is a pipe
im=""; command -v magick >/dev/null 2>&1 && im=magick || { command -v convert >/dev/null 2>&1 && im=convert; }

if [[ $vt =~ ^tty[0-9]+$ && -c /dev/fb0 && -n $im ]] && command -v fbi >/dev/null 2>&1; then
  d=$(mktemp -d) || exit 0
  trap 'rm -rf "$d"' EXIT
  if qrencode -s 10 -m 4 -o "$d/qr.png" --foreground=000000 --background=ffffff "$url" 2>/dev/null &&
     "$im" "$d/qr.png" \
       \( -size 800x48 xc:white -font DejaVu-Sans-Mono -pointsize 18 -fill black -gravity center -annotate 0 "$url" \) \
       -background white -gravity center -append "$d/qr-addr.png" 2>/dev/null; then
    echo "   A picture of the code is about to fill the screen. Scan it with your phone, then press q to come back."
    sleep 2
    # </dev/tty: fbi reads the keyboard from the console even when this script's stdin is a pipe. -T N: draw on this console.
    if sudo fbi -T "${vt#tty}" -a -1 --noverbose "$d/qr-addr.png" </dev/tty >/dev/null 2>&1; then exit 0; fi
    echo "   (The picture could not be shown; the text version follows.)"
  fi
fi
qrencode -t ANSIUTF8 -m 2 -s 1 "$url" || true
exit 0
