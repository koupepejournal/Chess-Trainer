#!/bin/sh
# Serves the app at http://localhost:8000 (the engine needs a web server; opening index.html directly won't work)
cd "$(dirname "$0")"
PORT=${1:-8000}
echo "Chess trainer running at http://localhost:$PORT  (Ctrl+C to stop)"
IP=$( (ipconfig getifaddr en0 || hostname -I | awk '{print $1}') 2>/dev/null )
[ -n "$IP" ] && echo "On a phone on the same Wi-Fi, open http://$IP:$PORT"
( sleep 1; (xdg-open "http://localhost:$PORT" || open "http://localhost:$PORT") >/dev/null 2>&1 ) &
python3 -m http.server "$PORT" 2>/dev/null || python -m http.server "$PORT" || npx --yes serve -l "$PORT" .
