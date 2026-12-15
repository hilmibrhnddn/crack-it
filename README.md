# Crack It

A private notebook and coach for a two-player number guessing game played over a video call.

You both agree how many digits (3–9) and whether 0 is allowed, and each pick a secret number (digits can repeat).
You take turns guessing. After each guess the other player says only how many digits are right **and** in the
right spot. First to get every digit wins.

The app is for one player. It keeps your number hidden (hold to peek), logs your guesses and her answers, and coaches you:

- **Clue on:** the coach names your best next guess and how far it should narrow things down.
- **Clue off:** no answer given. You see how many numbers still fit your notes, a digit board showing which digits
  are likely, maybe, long shots or ruled out in each spot, and a check on your own guess (does it fit your notes, how strong is it).
- **Misheard a score?** Tap that guess in "Your guesses" and pick the score she really meant; the coach redoes its sums.
  If no number fits your notes any more, the app lists the guesses whose score, if it were different, would make them fit again.

Everything stays on the phone. It works with no internet once installed.

## Put it on an iPhone

The app is a set of static files. It has to be opened once from an `https://` address so Safari can install it:

1. Host this `number-game` folder on any static HTTPS host (GitHub Pages, Netlify, Cloudflare Pages…).
2. On the iPhone, open that address in **Safari**.
3. Tap **Share → Add to Home Screen**.
4. Open it from the home screen. From now on it opens full-screen and works offline.

Games are saved on the phone as you play, so closing the app never loses a game.

## How the coach works

The only feedback is a count of exact hits, so up to a billion numbers can fit at the start. `solver.js` never lists
them: it counts them exactly with a dynamic programme over the spots (the state is how many hits each past guess has
collected so far). The same tables give exact per-spot odds, fair random samples, and the full list once it is small.
The coach scores candidate guesses by how evenly they split what is left (information gain) and favours guesses that
could win on the spot near the end. On average it needs about **digits + 6** turns (3 digits ≈ 9, 7 ≈ 13, 9 ≈ 15),
which matches a slow reference coach that tries every possible guess. The work runs in a Web Worker (`worker.js`).

## Develop

No build step. Serve the folder and open it:

```sh
python3 -m http.server 8000   # then open http://localhost:8000
npm test                      # solver tests (Node 18+)
```

When you change any file, bump `CACHE` in `sw.js` (e.g. `crackit-v3`) so installed phones pick up the new version.
An open page reloads itself once when the update takes over.

Fonts: Bricolage Grotesque and Inter, both under the SIL Open Font License (see `fonts/`).
