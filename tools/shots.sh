#!/bin/sh
# Takes the pictures that ios/Tests wishes for: tools/shots.sh <simulator> <folder>, beside the tests with SHOTS=<folder>.
while true; do
  for wish in "$2"/*.wish; do
    [ -e "$wish" ] || continue
    xcrun simctl io "$1" screenshot "${wish%.wish}.png" >/dev/null 2>&1
    rm -f "$wish"
  done
  sleep 0.2
done
