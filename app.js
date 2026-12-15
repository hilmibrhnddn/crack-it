/* Crack It: a private notebook and coach for a two-player number guessing game. */
(function () {
  'use strict';

  const STORE_KEY = 'crackit.v1';
  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');

  // ---------- State ----------

  function fresh() {
    return {
      screen: 'rules',            // rules | secret | game | won | lost
      rules: { length: 7, zero: true },
      draft: '',                  // number being typed on the "Your number" screen
      secret: '',                 // my locked-in number
      history: [],                // [{ guess, score }]
      clue: true,
      sheet: null,                // { guess, score, editing }
      fix: null,                  // { index, score }: fixing the score of a logged guess
      menu: null,                 // null | 'main' | 'confirm-new'
      lostCount: null             // how many numbers still fitted when she won
    };
  }

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.rules && Array.isArray(s.history)) {
        const st = Object.assign(fresh(), s, { menu: null });
        if (st.fix && !(st.fix.index >= 0 && st.fix.index < st.history.length)) st.fix = null;
        return st;
      }
    } catch (e) { /* start fresh */ }
    return fresh();
  }

  let state = load();
  let fx = {};            // one-shot animation hints for the next render
  let analysis = null;    // coach result for the current notes
  let rating = null;      // judgement of the guess in the sheet

  function save() {
    try {
      const { menu, ...keep } = state;
      localStorage.setItem(STORE_KEY, JSON.stringify(keep));
    } catch (e) { /* private mode: play on without saving */ }
  }

  function set(patch, hints) {
    state = Object.assign({}, state, patch);
    fx = hints || {};
    save();
    render();
  }

  // ---------- Coach (runs in a worker, falls back to this thread) ----------

  let worker = null;
  let reqId = 0;
  const pending = new Map();
  const localCache = { key: null, model: null };

  function localCompute(msg) {
    const key = JSON.stringify([msg.rules, msg.history]);
    if (localCache.key !== key) Object.assign(localCache, { key, model: Solver.createModel(msg.rules, msg.history) });
    const m = localCache.model;
    if (msg.type === 'analyze') {
      return {
        count: m.count, total: m.total, odds: m.odds,
        suggestion: Solver.suggest(m, msg.rules, msg.history),
        fixes: m.count ? [] : Solver.fixes(msg.rules, msg.history)
      };
    }
    return { rating: Solver.rate(m, msg.rules, msg.history, msg.guess) };
  }

  try {
    worker = new Worker('worker.js');
    worker.onmessage = (e) => {
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      if (p) p.resolve(e.data);
    };
    worker.onerror = () => {
      worker = null;
      for (const [id, p] of pending) { pending.delete(id); p.resolve(localCompute(p.msg)); }
    };
  } catch (e) { worker = null; }

  function ask(msg) {
    return new Promise((resolve) => {
      if (worker) {
        const id = ++reqId;
        pending.set(id, { resolve, msg });
        worker.postMessage(Object.assign({ id }, msg));
      } else {
        setTimeout(() => resolve(localCompute(msg)), 0);
      }
    });
  }

  const notesKey = () => JSON.stringify([state.rules, state.history]);

  function ensureAnalysis() {
    const key = notesKey();
    if (analysis && analysis.key === key) return;
    if (analysis && analysis.loadingKey === key) return;
    const prevCount = analysis && analysis.count != null ? analysis.count : null;
    analysis = { loadingKey: key, prevCount };
    ask({ type: 'analyze', rules: state.rules, history: state.history }).then((res) => {
      if (notesKey() !== key) return;
      analysis = Object.assign({ key, prevCount }, res);
      fx = { countFrom: prevCount };
      render();
    });
  }

  function ensureRating() {
    const s = state.sheet;
    if (!s || s.guess.length !== state.rules.length) return;
    const key = notesKey() + '|' + s.guess;
    if (rating && (rating.key === key || rating.loadingKey === key)) return;
    rating = { loadingKey: key };
    ask({ type: 'rate', rules: state.rules, history: state.history, guess: s.guess }).then((res) => {
      if (!state.sheet || notesKey() + '|' + state.sheet.guess !== key) return;
      rating = Object.assign({ key }, res.rating);
      fx = {};
      render();
    });
  }

  // ---------- Helpers ----------

  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const range = (n) => Array.from({ length: n }, (_, i) => i);
  const digitsLabel = (r) => `${r.length} digits · ${r.zero ? '0' : '1'}–9`;
  const totalFor = (r) => Math.pow(r.zero ? 10 : 9, r.length);
  const turnsFor = (r) => r.length + 6; // from simulated games with the coach

  function about(x) {
    if (x < 1.5) return '1';
    if (x < 100) return fmt(x);
    const p = Math.pow(10, Math.floor(Math.log10(x)) - 1);
    return fmt(Math.round(x / p) * p);
  }

  function randomNumber(r) {
    const digits = r.zero ? '0123456789' : '123456789';
    const buf = new Uint32Array(r.length);
    (window.crypto || window.msCrypto).getRandomValues(buf);
    return Array.from(buf, (v) => digits[v % digits.length]).join('');
  }

  function level(p) {
    if (p >= 1 - 1e-9) return 'locked';
    if (p <= 1e-12) return 'out';
    if (p >= 0.25) return 'likely';
    if (p >= 0.1) return 'maybe';
    return 'long';
  }

  function showToast(text) {
    toastEl.textContent = text;
    toastEl.classList.remove('show');
    void toastEl.offsetWidth;
    toastEl.classList.add('show');
  }

  // ---------- Icons ----------

  const ico = {
    arrow: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    back: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#03203D" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>',
    close: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#03203D" stroke-width="2.5" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    dots: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="#03203D"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    eye: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#03203D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    dice: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#03203D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.2" fill="#03203D"/><circle cx="15.5" cy="15.5" r="1.2" fill="#03203D"/><circle cx="12" cy="12" r="1.2" fill="#03203D"/></svg>',
    del: '<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#03203D" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 5H9l-6 7 6 7h12z"/><path d="M16 9l-5 6M11 9l5 6"/></svg>',
    check: '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#03203D" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>',
    cross: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#03203D" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    undo: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/></svg>',
    flag: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
    restart: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8"/><path d="M3 3v5h5"/></svg>'
  };

  // ---------- Pieces ----------

  function switchBtn(action, on, label, small) {
    return `<button type="button" role="switch" class="switch${small ? ' switch-sm' : ''}" aria-checked="${on}" aria-label="${label}" data-action="${action}"></button>`;
  }

  function entryTiles(value, L, popIndex, extra) {
    const tiles = range(L).map((i) => {
      const d = value[i];
      if (d !== undefined) return `<div class="tile${i === popIndex ? ' pop' : ''}">${d}</div>`;
      if (i === value.length) return '<div class="tile cursor" aria-hidden="true"></div>';
      return '<div class="tile empty" aria-hidden="true"></div>';
    }).join('');
    return `<div class="tiles${extra ? ' ' + extra : ''}" data-len="${L}" aria-label="${value ? value.split('').join(' ') : 'empty'}">${tiles}</div>`;
  }

  function keypad(zero) {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((k) =>
      `<button type="button" class="key" data-action="key" data-key="${k}">${k}</button>`).join('');
    return `<div class="keypad">${keys}
      <button type="button" class="key alt" data-action="key" data-key="clear">Clear</button>
      <button type="button" class="key" data-action="key" data-key="0"${zero ? '' : ' disabled aria-label="0 is not allowed"'}>0</button>
      <button type="button" class="key alt" data-action="key" data-key="back" aria-label="Delete">${ico.del}</button>
    </div>`;
  }

  // ---------- Screens ----------

  function viewRules() {
    const r = state.rules;
    const chips = [3, 4, 5, 6, 7, 8, 9].map((n) =>
      `<button type="button" class="chip" data-action="length" data-n="${n}" aria-pressed="${n === r.length}" aria-label="${n} digits">${n}</button>`).join('');
    return `<main class="screen${fx.enter ? ' screen-in' : ''}">
      <div class="scroll">
        <header class="intro">
          <div class="eyebrow">New game</div>
          <h1 class="display">Set the rules</h1>
          <p class="lede">Agree these together, then you each pick a number.</p>
        </header>
        <section class="card">
          <div class="card-row"><h2 class="card-title">How many digits</h2><div class="big-num">${r.length}</div></div>
          <div class="chips" role="group" aria-label="How many digits">${chips}</div>
        </section>
        <section class="card card-row">
          <div><h2 class="card-title">Include 0</h2><div class="card-sub">Digits can be ${r.zero ? '0' : '1'} to 9</div></div>
          ${switchBtn('toggle-zero', r.zero, 'Include 0')}
        </section>
        <section class="fact">
          <div class="fact-label">Her number is one of</div>
          <div class="fact-num">${fmt(totalFor(r))}</div>
          <div class="fact-note">Digits can repeat. With the coach, ${r.length} digits usually takes about ${turnsFor(r)} turns.</div>
        </section>
      </div>
      <div class="dock">
        <button type="button" class="btn btn-primary" data-action="to-secret">Pick my number ${ico.arrow}</button>
      </div>
    </main>`;
  }

  function viewSecret() {
    const r = state.rules;
    const full = state.draft.length === r.length;
    return `<main class="screen${fx.enter ? ' screen-in' : ''}">
      <div class="scroll">
        <div class="card-row">
          <button type="button" class="icon-btn" data-action="to-rules" aria-label="Back to rules">${ico.back}</button>
          <button type="button" class="btn-small" data-action="random" style="align-self: center">${ico.dice} Pick one for me</button>
        </div>
        <header class="intro">
          <h1 class="display">Your number</h1>
          <div class="sub">${digitsLabel(r)}</div>
          <p class="lede">She has to crack this one. It stays hidden until you hold to peek.</p>
        </header>
        ${entryTiles(state.draft, r.length, fx.pop)}
      </div>
      <div class="dock">
        ${keypad(r.zero)}
        <button type="button" class="btn btn-primary" data-action="lock"${full ? '' : ' disabled'}>Lock it in</button>
      </div>
    </main>`;
  }

  function coachCard() {
    const L = state.rules.length;
    if (!analysis || analysis.key !== notesKey()) {
      return `<section class="coach" aria-busy="true">
        <div class="card-row"><div class="eyebrow">Try next</div><div class="sub" style="color: var(--on-dark)">Thinking…</div></div>
        <div class="thinking">${range(L).map(() => '<span></span>').join('')}</div>
        <p>Working out your best move.</p>
      </section>`;
    }
    const s = analysis.suggestion;
    const flip = flippedKey !== analysis.key;
    flippedKey = analysis.key;
    const tiles = s.guess.split('').map((d, i) => `<div class="t${flip ? ' flip' : ''}" style="animation-delay:${i * 45}ms">${d}</div>`).join('');
    const text = s.answer
      ? 'Only one number fits your notes. Go for the win.'
      : `<strong>${fmt(analysis.count)}</strong> still fit. After this: about <strong>${about(s.expectedLeft)}</strong>.`;
    return `<section class="coach">
      <div class="card-row"><div class="eyebrow">${s.answer ? 'Go for the win' : 'Try next'}</div><div class="sub" style="color: var(--on-dark)">Coach</div></div>
      <div class="coach-tiles" data-len="${L}" aria-label="${s.guess.split('').join(' ')}">${tiles}</div>
      <p>${text}</p>
      <button type="button" class="btn btn-primary" data-action="use-suggestion">Use this guess</button>
    </section>`;
  }

  function notesCard() {
    const r = state.rules;
    const ready = analysis && analysis.key === notesKey();
    const count = ready ? analysis.count : (analysis && analysis.prevCount) || totalFor(r);
    const total = totalFor(r);
    const pct = count <= 1 ? 100 : Math.max(0, Math.min(100, Math.round((Math.log(total) - Math.log(count)) / Math.log(total) * 100)));
    const digits = r.zero ? range(10) : range(9).map((i) => i + 1);
    let cells = '<div></div>' + digits.map((d) => `<div class="h">${d}</div>`).join('');
    const seen = new Set();
    range(r.length).forEach((j) => {
      cells += `<div class="r">${j + 1}</div>`;
      digits.forEach((d) => {
        const lv = ready ? level(analysis.odds[j][d]) : 'maybe';
        seen.add(lv);
        cells += `<div class="cell lv-${lv}" aria-label="Spot ${j + 1}, ${d}: ${lv}">${d}</div>`;
      });
    });
    const legendItems = [
      ['locked', 'Locked in', 'background: var(--red)'],
      ['likely', 'Likely', 'background: var(--eg)'],
      ['maybe', 'Maybe', 'background: var(--stone)'],
      ['long', 'Long shot', 'background: var(--white); border: 1.5px solid var(--soft)'],
      ['out', 'Ruled out', 'border: 1.5px dashed var(--dash)']
    ].filter(([lv]) => lv !== 'locked' || seen.has('locked'));
    const legend = legendItems.map(([, label, style]) => `<span><i style="${style}"></i>${label}</span>`).join('');
    return `<section class="card">
      <div class="count-row">
        <div class="count-num" id="count-num">${fmt(count)}</div>
        <div class="count-label">${count === 1 ? 'number fits your notes' : 'numbers still fit your notes'}</div>
      </div>
      <div>
        <div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Progress"><div style="width:${pct}%"></div></div>
        <div class="bar-label">${pct}% of the way from ${fmt(total)} to 1</div>
      </div>
      <div class="rule"></div>
      <div class="board-head"><div class="board-title">Digit board</div><div class="board-note">Spot 1–${r.length} · digit ${r.zero ? '0' : '1'}–9</div></div>
      <div class="board" style="grid-template-columns: 22px repeat(${digits.length}, minmax(0, 1fr))">${cells}</div>
      <div class="legend">${legend}</div>
    </section>`;
  }

  function contradictionCard() {
    const fixes = (analysis && analysis.fixes) || [];
    if (!fixes.length) {
      return `<section class="warn" role="alert">
        <h2>No number fits all your notes</h2>
        <p>More than one score may be off. Check your last few with her, or undo your last guess and log it again.</p>
        <button type="button" class="btn" data-action="undo">${ico.undo} Undo last guess</button>
      </section>`;
    }
    const items = fixes.map((f) => `<div class="fix-item">
        <div class="fix-text">
          <div class="fix-title"><b>Guess ${f.index + 1}</b> <span>· You logged ${f.from}</span></div>
          <div class="fix-digits">${state.history[f.index].guess.split('').join(' ')}</div>
        </div>
        <button type="button" class="fix-btn" data-action="apply-fix" data-i="${f.index}" data-n="${f.to}">Make it ${f.to}</button>
      </div>`).join('');
    return `<section class="warn" role="alert">
      <h2>No number fits all your notes</h2>
      <p>One score is probably off. Ask her to recheck these guesses. Fixing any one of them makes your notes fit again.</p>
      <div class="fix-list">${items}</div>
      <button type="button" class="btn btn-quiet" data-action="undo">Undo last guess instead</button>
    </section>`;
  }

  function guessRows() {
    const L = state.rules.length;
    if (!state.history.length) {
      return '<div class="empty-note">No guesses yet. Make your first one, then write down what she says.</div>';
    }
    const ready = analysis && analysis.key === notesKey() && analysis.count > 0;
    const rows = state.history.map((h, i) => {
      const tiles = h.guess.split('').map((d, j) => {
        const lv = ready ? level(analysis.odds[j][+d]) : '';
        const cls = lv === 'out' ? ' out' : lv === 'locked' ? ' locked' : '';
        return `<div class="t${cls}">${d}</div>`;
      }).join('');
      const enter = fx.newRow && i === state.history.length - 1 ? ' enter' : fx.fixedRow === i ? ' fixed' : '';
      return `<button type="button" class="row${enter}" data-action="open-fix" data-i="${i}" aria-label="Guess ${i + 1}: ${h.guess.split('').join(' ')}, ${h.score} right. Tap to fix the score.">
        <div class="n">${i + 1}</div>
        <div class="rt" data-len="${L}">${tiles}</div>
        <div class="sc"><b>${h.score}</b><small>right</small></div>
      </button>`;
    }).reverse().join('');
    return `<div class="rows">${rows}</div>`;
  }

  function viewGame() {
    const r = state.rules;
    const turn = state.history.length + 1;
    const ready = analysis && analysis.key === notesKey();
    const broken = ready && analysis.count === 0;
    const main = broken ? contradictionCard() : state.clue ? coachCard() : notesCard();
    return `<main class="screen${fx.enter ? ' screen-in' : ''}">
      <div class="scroll" id="game-scroll">
        <div class="game-head">
          <div>
            <h1 class="display-md">Turn ${turn}</h1>
            <div class="sub" style="margin-top: 4px">${digitsLabel(r)}</div>
          </div>
          <div class="head-right">
            <span class="clue">Clue ${switchBtn('toggle-clue', state.clue, 'Clue', true)}</span>
            <button type="button" class="icon-btn" data-action="menu" aria-label="Game menu">${ico.dots}</button>
          </div>
        </div>
        <button type="button" class="mine" data-peek aria-label="My number. Press and hold to peek.">
          ${ico.eye}<span class="label">My number</span><span class="digits">${'<i></i>'.repeat(r.length)}</span><span class="hint">Hold to peek</span>
        </button>
        ${main}
        <div class="list-head"><h2 class="list-title">Your guesses</h2>${state.history.length ? '<span class="list-hint">Tap one to fix its score</span>' : ''}</div>
        ${guessRows()}
      </div>
      <div class="dock">
        <button type="button" class="btn btn-primary" data-action="open-sheet">Make a guess</button>
      </div>
      ${state.sheet ? viewSheet() : ''}
      ${state.fix ? viewFix() : ''}
      ${state.menu ? viewMenu() : ''}
    </main>`;
  }

  function viewSheet() {
    const r = state.rules;
    const L = r.length;
    const s = state.sheet;
    const n = state.history.length + 1;
    const complete = s.guess.length === L;
    const typing = !complete || s.editing;
    const anim = fx.sheetOpen ? ' slide-up' : '';
    const fade = fx.sheetOpen ? ' fade-in' : '';
    let body;
    if (typing) {
      body = `${keypad(r.zero)}
        ${complete ? '<button type="button" class="btn btn-dark" data-action="done-editing">Next</button>' : ''}`;
    } else {
      body = `${helpers()}
        <div class="rule"></div>
        <div class="ask" id="ask">How many did she say were right?</div>
        ${scorePicker()}
        <div class="score-note">${scoreNote()}</div>
        <button type="button" class="btn btn-dark" data-action="log"${s.score == null ? ' disabled' : ''}>Log it</button>`;
    }
    const headBtn = !typing
      ? '<button type="button" class="btn-small" data-action="edit-guess" style="height: 36px; align-self: center">Edit digits</button>'
      : `<button type="button" class="icon-btn" data-action="close-sheet" aria-label="Close">${ico.close}</button>`;
    return `<div class="backdrop${fade}" data-action="close-sheet"></div>
      <section class="sheet${anim}" role="dialog" aria-modal="true" aria-label="Guess ${n}">
        <div class="handle"></div>
        <div class="sheet-head"><h2 class="display-sm">Guess ${n}</h2>${headBtn}</div>
        ${entryTiles(s.guess, L, fx.pop)}
        ${body}
      </section>`;
  }

  function viewFix() {
    const L = state.rules.length;
    const f = state.fix;
    const h = state.history[f.index];
    const anim = fx.sheetOpen ? ' slide-up' : '';
    const fade = fx.sheetOpen ? ' fade-in' : '';
    const cols = L > 8 ? Math.ceil(L / 2) : L;
    const chips = range(L).map((n) =>
      `<button type="button" class="score${n === h.score ? ' was' : ''}" data-action="fix-score" data-n="${n}" aria-pressed="${f.score === n}" aria-label="${n} right${n === h.score ? ' (what you logged)' : ''}">${n}</button>`).join('');
    const changed = f.score != null && f.score !== h.score;
    const note = changed
      ? `You logged ${h.score}. Save and the coach redoes its sums with ${f.score}.`
      : `You logged ${h.score}. Tap the score she really meant.`;
    return `<div class="backdrop${fade}" data-action="close-fix"></div>
      <section class="sheet${anim}" role="dialog" aria-modal="true" aria-label="Fix guess ${f.index + 1}">
        <div class="handle"></div>
        <div class="sheet-head"><h2 class="display-sm">Fix guess ${f.index + 1}</h2>
          <button type="button" class="icon-btn" data-action="close-fix" aria-label="Close">${ico.close}</button></div>
        ${entryTiles(h.guess, L, undefined, 'locked')}
        <div class="rule"></div>
        <div class="ask" id="fix-ask">How many were really right?</div>
        <div class="scores" role="group" aria-labelledby="fix-ask" style="grid-template-columns: repeat(${cols}, minmax(0, 1fr))">${chips}</div>
        <div class="score-note">${note}</div>
        <button type="button" class="btn btn-dark" data-action="save-fix"${changed ? '' : ' disabled'}>Save fix</button>
      </section>`;
  }

  function helpers() {
    const s = state.sheet;
    const key = notesKey() + '|' + s.guess;
    if (!rating || rating.key !== key) return '<div class="helpers"><div class="helper dim">Checking your guess…</div></div>';
    const out = [];
    if (rating.repeat) out.push(`<div class="helper bad">${ico.cross} Already guessed</div>`);
    else if (rating.fits) out.push(`<div class="helper">${ico.check} Fits your notes</div>`);
    else out.push(`<div class="helper">${ico.cross} Can't be her number</div>`);
    const words = ['', 'Barely helps', 'Weak guess', 'Okay guess', 'Good guess', 'Strong guess'];
    const bars = range(5).map((i) => `<i class="${i < rating.strength ? 'on' : ''}" style="height:${6 + i * 3}px"></i>`).join('');
    out.push(`<div class="helper"><span class="bars" aria-hidden="true">${bars}</span>${words[rating.strength]}</div>`);
    return `<div class="helpers">${out.join('')}</div>`;
  }

  function scorePicker() {
    const L = state.rules.length;
    const cols = L + 1 > 8 ? Math.ceil((L + 1) / 2) : L + 1;
    const chips = range(L + 1).map((n) =>
      `<button type="button" class="score" data-action="score" data-n="${n}" aria-pressed="${state.sheet.score === n}" aria-label="${n} right">${n}</button>`).join('');
    return `<div class="scores" role="group" aria-labelledby="ask" style="grid-template-columns: repeat(${cols}, minmax(0, 1fr))">${chips}</div>`;
  }

  function scoreNote() {
    const sc = state.sheet.score;
    const L = state.rules.length;
    if (sc == null) return 'Tap the number she tells you.';
    if (sc === L) return 'All of them? That’s the win!';
    if (sc === 0) return `A zero is great news: it rules out ${L} digits in one go.`;
    return `${sc} in the right spot. Log it and the coach will update.`;
  }

  function viewMenu() {
    const fade = fx.menuOpen ? ' fade-in' : '';
    const anim = fx.menuOpen ? ' slide-up' : '';
    let inner;
    if (state.menu === 'confirm-new') {
      inner = `<h2>Start a new game?</h2>
        <p>This game and your notes will be cleared.</p>
        <button type="button" class="menu-item danger" data-action="new-game">${ico.restart} Yes, start over</button>
        <button type="button" class="menu-cancel" data-action="close-menu">Keep playing</button>`;
    } else {
      inner = `<button type="button" class="menu-item" data-action="undo"${state.history.length ? '' : ' disabled'}>${ico.undo} Undo last guess</button>
        <button type="button" class="menu-item" data-action="lost">${ico.flag} She cracked my number</button>
        <button type="button" class="menu-item" data-action="confirm-new">${ico.restart} New game</button>
        <button type="button" class="menu-cancel" data-action="close-menu">Cancel</button>`;
    }
    return `<div class="backdrop${fade}" data-action="close-menu"></div>
      <section class="sheet menu${anim}" role="dialog" aria-modal="true" aria-label="Game menu">
        <div class="handle"></div>${inner}
      </section>`;
  }

  function viewEnd(won) {
    const r = state.rules;
    const turns = state.history.length;
    const number = won ? state.history[state.history.length - 1].guess : state.secret;
    const tiles = number.split('').map((d, i) =>
      `<div class="tile${won ? '' : ' calm'}" style="animation-delay:${120 + i * 70}ms">${d}</div>`).join('');
    const confetti = won && fx.enter ? `<div class="confetti" aria-hidden="true">${range(36).map((i) => {
      const colors = ['#EB2F33', '#FFFFFF', '#639CC5'];
      const w = 6 + (i * 7) % 10;
      const h = i % 3 === 0 ? w : 5;
      return `<i style="left:${(i * 37) % 100}%; width:${w}px; height:${h}px; background:${colors[i % 3]}; animation-duration:${2.2 + (i % 7) * 0.35}s; animation-delay:${(i % 9) * 0.12}s"></i>`;
    }).join('')}</div>` : '';
    const head = won
      ? `<div class="eyebrow">Turn ${turns}</div><h1 class="huge">Cracked it.</h1><p>Her number was</p>`
      : '<div class="eyebrow">Game over</div><h1 class="huge">She got yours.</h1><p>Your number was</p>';
    const tail = won
      ? `<p>${turns} ${turns === 1 ? 'turn' : 'turns'} to go from <strong>${fmt(totalFor(r))}</strong> possible numbers down to <strong>1</strong>.</p>`
      : state.lostCount && state.history.length ? `<p>You had hers down to <strong>${fmt(state.lostCount)}</strong> ${state.lostCount === 1 ? 'number' : 'possible numbers'}. Next time.</p>` : '<p>Next time.</p>';
    return `<main class="screen end${fx.enter ? ' screen-in' : ''}">
      ${confetti}
      <div class="scroll">
        ${head}
        <div class="tiles" data-len="${r.length}">${tiles}</div>
        ${tail}
      </div>
      <div class="dock">
        <button type="button" class="btn btn-primary" data-action="rematch">Rematch, same rules</button>
        <button type="button" class="btn btn-outline" data-action="to-rules-new">New rules</button>
      </div>
    </main>`;
  }

  // ---------- Render ----------

  let lastScreen = null;
  let flippedKey = null;   // coach tiles flip in only when the advice changes

  function render() {
    if (state.screen !== lastScreen) { fx.enter = true; lastScreen = state.screen; }
    const scroller = document.getElementById('game-scroll');
    const keepScroll = scroller ? scroller.scrollTop : 0;
    let html;
    switch (state.screen) {
      case 'secret': html = viewSecret(); break;
      case 'game': ensureAnalysis(); ensureRating(); html = viewGame(); break;
      case 'won': html = viewEnd(true); break;
      case 'lost': html = viewEnd(false); break;
      default: html = viewRules();
    }
    app.innerHTML = html;
    const ended = state.screen === 'won' || state.screen === 'lost';
    document.body.style.background = ended ? '#03203D' : '';
    // A panel covers the spot where messages appear, so clear any message when one is open.
    if (ended || state.sheet || state.fix || state.menu) toastEl.classList.remove('show');
    const sc = document.getElementById('game-scroll');
    if (sc) sc.scrollTop = fx.toTop ? 0 : keepScroll;
    if (fx.countFrom != null) tweenCount(fx.countFrom);
    if (fx.focus) {
      const el = app.querySelector(fx.focus);
      if (el) el.focus({ preventScroll: true });
    }
    fx = {};
  }

  function tweenCount(from) {
    const el = document.getElementById('count-num');
    if (!el || !analysis || from === analysis.count) return;
    const to = analysis.count;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const start = performance.now();
    const dur = 700;
    const a = Math.log(Math.max(from, 1));
    const b = Math.log(Math.max(to, 1));
    (function frame(now) {
      const t = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      if (!el.isConnected) return;
      el.textContent = fmt(Math.exp(a + (b - a) * e));
      if (t < 1) requestAnimationFrame(frame);
      else el.textContent = fmt(to);
    })(start);
  }

  // ---------- Actions ----------

  function typeDigit(k) {
    const L = state.rules.length;
    if (state.screen === 'secret') {
      let d = state.draft;
      if (k === 'clear') d = '';
      else if (k === 'back') d = d.slice(0, -1);
      else if (d.length < L) d += k;
      else return;
      set({ draft: d }, { pop: k.length === 1 ? d.length - 1 : undefined });
      return;
    }
    if (state.screen === 'game' && state.sheet && (state.sheet.guess.length < L || state.sheet.editing)) {
      let g = state.sheet.guess;
      if (k === 'clear') g = '';
      else if (k === 'back') g = g.slice(0, -1);
      else if (g.length < L) g += k;
      else return;
      // A finished guess moves straight on to her answer, unless the player is editing.
      const editing = state.sheet.editing && g.length === L;
      set({ sheet: Object.assign({}, state.sheet, { guess: g, score: null, editing }) },
        { pop: k.length === 1 ? g.length - 1 : undefined });
    }
  }

  function applyFix(index, to) {
    const history = state.history.map((h, i) => (i === index ? { guess: h.guess, score: to } : h));
    set({ history, fix: null }, { fixedRow: index });
    showToast(`Guess ${index + 1} fixed`);
  }

  const actions = {
    length(el) {
      const n = +el.dataset.n;
      if (n === state.rules.length) return;
      set({ rules: Object.assign({}, state.rules, { length: n }), draft: '' });
    },
    'toggle-zero'() {
      set({ rules: Object.assign({}, state.rules, { zero: !state.rules.zero }), draft: '' });
    },
    'to-secret'() { set({ screen: 'secret' }); },
    'to-rules'() { set({ screen: 'rules' }); },
    random() {
      const d = randomNumber(state.rules);
      set({ draft: d });
    },
    key(el) { typeDigit(el.dataset.key); },
    lock() {
      if (state.draft.length !== state.rules.length) return;
      analysis = null;
      set({ screen: 'game', secret: state.draft, draft: '', history: [], sheet: null, fix: null, menu: null, lostCount: null }, { enter: true, toTop: true });
    },
    'toggle-clue'() { set({ clue: !state.clue }); },
    menu() { set({ menu: 'main', fix: null }, { menuOpen: true }); },
    'close-menu'() { set({ menu: null }); },
    'confirm-new'() { set({ menu: 'confirm-new' }); },
    'new-game'() {
      analysis = null;
      set({ screen: 'rules', secret: '', draft: '', history: [], sheet: null, fix: null, menu: null, lostCount: null });
    },
    undo() {
      if (!state.history.length) return;
      set({ history: state.history.slice(0, -1), menu: null });
      showToast('Last guess removed');
    },
    lost() {
      const count = analysis && analysis.key === notesKey() ? analysis.count : null;
      set({ screen: 'lost', menu: null, sheet: null, lostCount: count });
    },
    'open-sheet'() {
      rating = null;
      set({ sheet: { guess: '', score: null, editing: false }, fix: null }, { sheetOpen: true });
    },
    'use-suggestion'() {
      if (!analysis || !analysis.suggestion) return;
      rating = null;
      set({ sheet: { guess: analysis.suggestion.guess, score: null, editing: false }, fix: null }, { sheetOpen: true });
    },
    'close-sheet'() {
      if (state.menu) { set({ menu: null }); return; }
      set({ sheet: null });
    },
    'edit-guess'() { set({ sheet: Object.assign({}, state.sheet, { editing: true, score: null }) }); },
    'done-editing'() { set({ sheet: Object.assign({}, state.sheet, { editing: false }) }); },
    score(el) { set({ sheet: Object.assign({}, state.sheet, { score: +el.dataset.n }) }); },
    'open-fix'(el) {
      const index = +el.dataset.i;
      if (!(index >= 0 && index < state.history.length)) return;
      set({ fix: { index, score: null } }, { sheetOpen: true });
    },
    'fix-score'(el) { if (state.fix) set({ fix: Object.assign({}, state.fix, { score: +el.dataset.n }) }); },
    'close-fix'() { set({ fix: null }); },
    'apply-fix'(el) {
      const index = +el.dataset.i;
      const to = +el.dataset.n;
      if (!(index >= 0 && index < state.history.length) || !(to >= 0 && to < state.rules.length)) return;
      applyFix(index, to);
    },
    'save-fix'() {
      const f = state.fix;
      if (!f || f.score == null || f.score === state.history[f.index].score) return;
      applyFix(f.index, f.score);
    },
    log() {
      const s = state.sheet;
      if (!s || s.score == null || s.guess.length !== state.rules.length) return;
      const history = state.history.concat([{ guess: s.guess, score: s.score }]);
      if (s.score === state.rules.length) {
        set({ history, sheet: null, screen: 'won' });
        return;
      }
      set({ history, sheet: null }, { newRow: true, toTop: true });
      showToast('Logged. Her turn now.');
    },
    rematch() {
      analysis = null;
      set({ screen: 'secret', secret: '', draft: '', history: [], sheet: null, fix: null, menu: null, lostCount: null });
    },
    'to-rules-new'() {
      analysis = null;
      set({ screen: 'rules', secret: '', draft: '', history: [], sheet: null, fix: null, menu: null, lostCount: null });
    }
  };

  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = actions[el.dataset.action];
    if (fn) fn(el);
  });

  // Hold to peek at my number: handled directly so a press is never interrupted by a re-render.
  function peek(el, on) {
    el.classList.toggle('peeking', on);
    const digits = el.querySelector('.digits');
    if (on) digits.textContent = state.secret;
    else digits.innerHTML = '<i></i>'.repeat(state.rules.length);
    el.querySelector('.hint').textContent = on ? 'Let go to hide' : 'Hold to peek';
  }
  app.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('[data-peek]');
    if (!el) return;
    peek(el, true);
    const end = () => {
      peek(el, false);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
  app.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-peek]')) e.preventDefault(); });

  // Typing with a keyboard works too (handy on iPad or a computer).
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) {
      if (e.key === '0' && !state.rules.zero) return;
      typeDigit(e.key);
    } else if (e.key === 'Backspace') {
      typeDigit('back');
    } else if (e.key === 'Escape' && state.screen === 'game') {
      if (state.menu) set({ menu: null });
      else if (state.fix) set({ fix: null });
      else if (state.sheet) set({ sheet: null });
    }
  });

  render();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // When an update takes over an open page, reload once so the new version shows straight away.
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      reloading = true;
      location.reload();
    });
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
})();
