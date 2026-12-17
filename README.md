# Chess trainer

Free puzzles and game review that run in your browser, on computer and phone. Nothing is sent anywhere
except requests for puzzles and games from Lichess and chess.com, and your progress to your own GitHub (if you turn on sync).

## The app's address

It's hosted free on GitHub Pages from this repository:
**https://koupepejournal.github.io/Chess-Trainer/**

One fixed address, no hosting account and no limits. Every change pushed to `main` goes live
by itself within a minute or two, and installed copies switch to it the next time they're opened.

(Setup, done once: the repository is public, and Settings → Pages → *Deploy from a branch*, `main`, `/ (root)`.)

## Install it on your phone

Open the address above on your phone:
- **iPhone (Safari):** tap Share, then **Add to Home Screen**.
- **Android (Chrome):** tap **Install app**, or ⋮ → *Install app* / *Add to Home screen*.

It opens full-screen from its own icon and runs entirely on the phone, so your computer can be off.
After the first launch it also works offline, apart from Lichess puzzles and fetching chess.com/Lichess games.

## Sync between computer and phone

Progress (rating, puzzle history, missed puzzles, reviewed games) syncs automatically through a private
"secret gist" in your GitHub account. Set it up once per device, on Stats → *Sync between devices*:

1. Create a key at https://github.com/settings/tokens/new?scopes=gist&description=Chess%20trainer%20sync:
   expiration **No expiration**, only **gist** ticked, then **Generate token** and copy it.
2. Paste it on the computer, and the **same key** in the phone's home-screen app.

Each device then syncs a few seconds after every puzzle, and whenever the app is opened.
The key stays on the device and is never in backups. On iPhone, Safari and the home-screen app keep
separate storage, so enter the key in the home-screen app and use that.
You only need to enter it again if you delete the app or clear the browser's data.

## Run it on your own computer (optional)

You need Python 3, which is already installed on macOS and Linux. On Windows, get it from python.org.

- **macOS / Linux:** `./start.sh`
- **Windows:** double-click `start.bat`

Then open <http://localhost:8000>. You have to run it through `start`; opening `index.html`
directly won't work, because browsers only run the chess engine from a web server.

## What's in it

**Puzzles**
- **Rated:** endless puzzles from Lichess's free puzzle API, matched to your rating.
  Your rating is an Elo-style number kept in your browser.
  You can filter by theme (forks, pins, mate in 2, endgames and about 40 more).
- **Rush:** 3-minute, 5-minute or survival mode. Puzzles get harder as you go, and three misses end the run.
- **Missed:** every puzzle you fail comes back after 10 minutes, then after 1, 3, 7 and 21 days (spaced repetition).
- **My games:** puzzles made from your own mistakes in games you've reviewed.
- Hints, show solution, and "Analyze with engine" after each puzzle.

**Game review**
- Load your recent games by username from **chess.com** or **Lichess**, or paste a PGN or open a `.pgn` file.
- Stockfish 19 runs in the browser and labels every move: Brilliant, Great, Best, Excellent,
  Good, Inaccuracy, Mistake, Miss or Blunder. It also gives accuracy for both players, an eval bar and an eval graph.
- For each move it shows what was best and the line that follows. Play your own moves on the board to explore alternatives with live engine lines.
- "Retry my mistakes" lets you replay the positions where you went wrong. "Save mistakes as puzzles" adds them to Puzzles → My games.
- Depth: Fast (12), Standard (16) or Deep (20). A 40-move game takes about 30 seconds on Fast and a couple of minutes on Standard.

**Stats:** rating chart, solve rate, your weakest themes, reviewed games, and backup export/import.

## Offline puzzles

The app ships with 43 starter puzzles. For a big offline set, download the free Lichess
puzzle database (`lichess_db_puzzle.csv.zst`, CC0) from https://database.lichess.org/#puzzles.
Decompress it with 7-Zip or `zstd -d`, then use **Stats → Import puzzle CSV**. The app keeps
a spread of up to 60,000 popular puzzles across all ratings and switches to offline mode.

## Make puzzles from a pile of your games (optional)

```
cd tools && npm install
node mine-puzzles.mjs my-games.pgn > ../data/starter-puzzles.json
```

This is how the starter pack was built, from `tools/sample-games.pgn`.

## If you change the code

Run `node tools/make-sw.mjs` afterwards. It refreshes `sw.js`, the list of files the installed app keeps
offline, so phones notice there's a new version.

## Notes

- Progress lives in your browser's storage, synced through GitHub if sync is on. Stats → Export backup also saves it to a file.
- Move labels follow the usual win-probability method (as Lichess does). They'll be close to chess.com's but won't match exactly.
- Libraries: Stockfish.js (GPLv3), chess.js (BSD-2), and the cburnett piece set from Lichess (GPLv2+). This is fine for personal use.
