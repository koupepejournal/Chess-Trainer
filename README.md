# Chess trainer

Free, private puzzles and game review that run in your browser. There's no account, and
nothing is sent anywhere except requests for puzzles and games from Lichess and chess.com.

## Run it

You need Python 3, which is already installed on macOS and Linux. On Windows, get it from python.org.

- **macOS / Linux:** `./start.sh`
- **Windows:** double-click `start.bat`

Then open <http://localhost:8000>. You have to run it through `start`; opening `index.html`
directly won't work, because browsers only run the chess engine from a web server.

## Use it on your phone (installable app)

Phones only install web apps served from an **https://** address, so put the folder online once. It's free:

1. Go to https://app.netlify.com/drop and make a free account.
2. Drag the whole `chess-trainer` folder onto the page. You get an address like `https://something.netlify.app`.
3. Open that address on your phone:
   - **Android (Chrome):** tap **Install app** on the home screen, or ⋮ → *Install app* / *Add to Home screen*.
   - **iPhone (Safari):** tap Share, then **Add to Home Screen**.

It then opens full-screen from its own icon. After the first launch it works offline, apart from the online
parts: Lichess puzzles and fetching chess.com/Lichess games. Offline it uses the built-in puzzles,
any puzzle file you imported, and your saved games. Game analysis runs on the phone, so it works offline too.

**To update:** drag the new folder onto your Netlify site's *Deploys* page. Phones pick up the new
version the next time the app is opened.

Your phone keeps its own progress. To move progress between devices, use Stats → Export backup / Import backup.

Without hosting, you can also open it on a phone on the same Wi-Fi as the computer running `start`.
Use the address `start.sh` prints, e.g. `http://192.168.1.23:8000`. That works in the browser, but it can't be installed (no https).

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

- Progress lives in your browser's storage. Use Stats → Export backup to move it between browsers or machines.
- Move labels follow the usual win-probability method (as Lichess does). They'll be close to chess.com's but won't match exactly.
- Libraries: Stockfish.js (GPLv3), chess.js (BSD-2), and the cburnett piece set from Lichess (GPLv2+). This is fine for personal use.
