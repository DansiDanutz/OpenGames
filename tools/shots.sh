#!/bin/sh
# Takes the pictures that ios/Tests wishes for: tools/shots.sh <simulator> <folder>, beside the tests with SHOTS=<folder>.
while true; do
  for wish in "$2"/*.wish; do
    [ -e "$wish" ] || continue
    # Sometimes the first picture hangs: after 15 seconds it is asked for again, unless the test has gone on.
    perl -e 'alarm 15; exec @ARGV' xcrun simctl io "$1" screenshot "$2/new.png" >/dev/null 2>&1 || continue
    [ -e "$wish" ] && mv "$2/new.png" "${wish%.wish}.png"
    rm -f "$wish" "$2/new.png"
  done
  sleep 0.2
done
