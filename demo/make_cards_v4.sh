#!/usr/bin/env bash
# Full-frame cards for the v3 demo: the path to mainnet, and the end card with the logo.
set -euo pipefail
cd "$(dirname "$0")"
C=../app/node_modules/@expo-google-fonts/bangers/400Regular/Bangers_400Regular.ttf
F=/System/Library/Fonts/Avenir\ Next.ttc
mkdir -p clips/v4/cards
rsvg-convert -w 460 ../app/assets/brand/mark.svg -o clips/v4/cards/logo.png

# Path to mainnet: four steps, left to right.
args=(-size 1920x1080 xc:'#0d0f14' -font "$C" -fill '#c3f53c' -pointsize 120 -annotate +120+300 'DEVNET TODAY. MAINNET NEXT.')
x=120
i=1
for step in "NOW|Devnet, play money,|EXP and boards" "MAINNET PROOF|Your duel record|on-chain" "TRADE IT FOR REAL|Jupiter swap from|your own wallet" "SPONSOR PRIZES|Weekly boards,|no entry fees"; do
  IFS='|' read -r t l1 l2 <<<"$step"
  col='#252b36'; [ $i -eq 1 ] && col='#c3f53c'
  args+=(-fill '#161a22' -stroke "$col" -strokewidth 5 -draw "roundrectangle $x,400 $((x + 380)),790 28,28" -stroke none)
  args+=(-font "$C" -fill '#ff3d7f' -pointsize 90 -annotate +$((x + 30))+520 "$i")
  args+=(-font "$C" -fill white -pointsize 50 -annotate +$((x + 30))+610 "$t")
  args+=(-font "$F" -fill '#c9ced8' -pointsize 34 -annotate +$((x + 30))+680 "$l1" -annotate +$((x + 30))+726 "$l2")
  x=$((x + 430)); i=$((i + 1))
done
args+=(-font "$F" -fill white -pointsize 40 -annotate +120+900 'BeCall never holds your funds or keys.')
args+=(-font "$F" -fill '#8a93a6' -pointsize 30 -annotate +120+960 'Real-stake duels only after a legal review, where allowed.')
magick "${args[@]}" clips/v4/cards/mainnet.png

# End card.
magick -size 1920x1080 xc:'#0d0f14' clips/v4/cards/logo.png -geometry +170+300 -composite \
  -font "$C" -fill '#c3f53c' -pointsize 230 -annotate +760+520 'BECALL' \
  -font "$F" -fill white -pointsize 54 -annotate +770+620 'Out-trade your friends.' -annotate +770+690 'CoinGecko keeps score.' \
  -fill '#c3f53c' -pointsize 40 -annotate +770+800 'github.com/tuenguyenhd/becall/releases' \
  -fill '#8a93a6' -pointsize 26 -annotate +770+930 'On-chain data by GeckoTerminal · Powered by CoinGecko API' -annotate +770+970 'Built for Solana Mobile' \
  clips/v4/cards/end.png
echo ok
