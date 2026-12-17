@echo off
REM Serves the app at http://localhost:8000 (the engine needs a web server; opening index.html directly won't work)
cd /d "%~dp0"
start "" http://localhost:8000
python -m http.server 8000 || py -m http.server 8000 || npx --yes serve -l 8000 .
