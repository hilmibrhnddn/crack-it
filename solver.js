/*
 * Solver for the number guessing game.
 *
 * Rules: a secret of `length` digits (0-9, or 1-9 when `zero` is false),
 * digits may repeat. After each guess the only feedback is how many digits
 * are right AND in the right spot.
 *
 * The set of numbers that fit the notes can be up to a billion strong, so it
 * is never listed. Instead we count it exactly with a dynamic programme over
 * the spots: the state after a prefix is "how many hits each guess has
 * collected so far". From the same tables we get exact per-spot digit odds,
 * uniform random samples and (when small) the full list.
 */
(function (root) {
  'use strict';

  function score(a, b) {
    let n = 0;
    for (let i = 0; i < a.length; i++) if (a[i] === b[i]) n++;
    return n;
  }

  // Small fast seeded random generator (mulberry32).
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function alphabet(rules) {
    const out = [];
    for (let d = rules.zero ? 0 : 1; d <= 9; d++) out.push(d);
    return out;
  }

  function emptyModel(rules) {
    const L = rules.length;
    const odds = [];
    for (let j = 0; j < L; j++) odds.push(new Array(10).fill(0));
    return {
      count: 0,
      total: Math.pow(alphabet(rules).length, L),
      odds,
      sample: () => [],
      enumerate: () => []
    };
  }

  function createModel(rules, history) {
    const L = rules.length;
    const alpha = alphabet(rules);
    const total = Math.pow(alpha.length, L);

    // Validate notes.
    for (const h of history) {
      if (h.guess.length !== L || h.score < 0 || h.score > L) return emptyModel(rules);
    }

    // Digits a spot may still hold: a guess that scored 0 rules out each of its digits in its spot.
    const allowed = [];
    for (let j = 0; j < L; j++) {
      allowed.push(alpha.filter((d) => history.every((h) => h.score !== 0 || Number(h.guess[j]) !== d)));
    }
    if (allowed.some((a) => a.length === 0)) return emptyModel(rules);

    // Every other guess becomes one counter in the state.
    const dims = history.filter((h) => h.score > 0);
    const K = dims.length;
    const target = dims.map((h) => h.score);
    const gd = dims.map((h) => h.guess.split('').map(Number));

    // reach[i][j] = spots from j onwards where guess i could still collect a hit.
    const reach = [];
    for (let i = 0; i < K; i++) {
      const r = new Array(L + 1).fill(0);
      for (let j = L - 1; j >= 0; j--) r[j] = r[j + 1] + (allowed[j].includes(gd[i][j]) ? 1 : 0);
      reach.push(r);
    }

    // State keys: mixed-radix integers when they fit safely, strings otherwise.
    let radix = 1;
    const mult = [];
    for (let i = 0; i < K; i++) {
      mult.push(radix);
      radix *= target[i] + 1;
    }
    const numeric = radix < 2 ** 52;
    const keyOf = numeric
      ? (c) => {
        let k = 0;
        for (let i = 0; i < K; i++) k += c[i] * mult[i];
        return k;
      }
      : (c) => c.join(',');

    // Per spot, digits that move the counters the same way are grouped together.
    const groups = [];
    for (let j = 0; j < L; j++) {
      const byVec = new Map();
      for (const d of allowed[j]) {
        const vec = gd.map((g) => (g[j] === d ? 1 : 0));
        const k = vec.join('');
        if (!byVec.has(k)) byVec.set(k, { vec, digits: [] });
        byVec.get(k).digits.push(d);
      }
      groups.push([...byVec.values()]);
    }

    // Move a state forward by one spot; null when it can no longer reach the target.
    function step(c, vec, j) {
      const n = new Array(K);
      for (let i = 0; i < K; i++) {
        const v = c[i] + vec[i];
        if (v > target[i] || target[i] - v > reach[i][j + 1]) return null;
        n[i] = v;
      }
      return n;
    }

    // Forward pass: F[j] maps key -> { c, n } (n = number of prefixes reaching it).
    const F = [new Map()];
    const start = new Array(K).fill(0);
    if (step(start, new Array(K).fill(0), -1) === null) return emptyModel(rules);
    F[0].set(keyOf(start), { c: start, n: 1 });
    for (let j = 0; j < L; j++) {
      const next = new Map();
      for (const s of F[j].values()) {
        for (const g of groups[j]) {
          const c = step(s.c, g.vec, j);
          if (!c) continue;
          const k = keyOf(c);
          const e = next.get(k);
          if (e) e.n += s.n * g.digits.length;
          else next.set(k, { c, n: s.n * g.digits.length });
        }
      }
      F.push(next);
    }
    const endKey = keyOf(target);
    const endState = F[L].get(endKey);
    const count = endState ? endState.n : 0;
    if (count === 0) return emptyModel(rules);

    // Backward pass: B[j] maps key -> number of ways to finish from that state.
    const B = new Array(L + 1);
    B[L] = new Map([[endKey, 1]]);
    for (let j = L - 1; j >= 0; j--) {
      const m = new Map();
      for (const [k, s] of F[j]) {
        let b = 0;
        for (const g of groups[j]) {
          const c = step(s.c, g.vec, j);
          if (!c) continue;
          const w = B[j + 1].get(keyOf(c));
          if (w) b += w * g.digits.length;
        }
        if (b) m.set(k, b);
      }
      B[j] = m;
    }

    // Exact odds of each digit in each spot.
    const odds = [];
    for (let j = 0; j < L; j++) {
      const row = new Array(10).fill(0);
      for (const [k, s] of F[j]) {
        if (!B[j].has(k)) continue;
        for (const g of groups[j]) {
          const c = step(s.c, g.vec, j);
          if (!c) continue;
          const w = B[j + 1].get(keyOf(c));
          if (!w) continue;
          for (const d of g.digits) row[d] += s.n * w;
        }
      }
      odds.push(row.map((x) => x / count));
    }

    // Choices from a state at spot j, weighted by how many endings they lead to.
    function choices(c, j) {
      const out = [];
      for (const g of groups[j]) {
        const n = step(c, g.vec, j);
        if (!n) continue;
        const w = B[j + 1].get(keyOf(n));
        if (w) out.push({ c: n, w: w * g.digits.length, digits: g.digits });
      }
      return out;
    }

    function sample(n, rand) {
      const out = [];
      for (let t = 0; t < n; t++) {
        let c = start;
        let s = '';
        for (let j = 0; j < L; j++) {
          const opts = choices(c, j);
          let total = 0;
          for (const o of opts) total += o.w;
          let r = rand() * total;
          let pick = opts[opts.length - 1];
          for (const o of opts) {
            r -= o.w;
            if (r < 0) { pick = o; break; }
          }
          s += pick.digits[Math.floor(rand() * pick.digits.length)];
          c = pick.c;
        }
        out.push(s);
      }
      return out;
    }

    function enumerate(limit) {
      if (count > limit) return null;
      const out = [];
      (function walk(c, j, prefix) {
        if (j === L) { out.push(prefix); return; }
        for (const o of choices(c, j)) for (const d of o.digits) walk(o.c, j + 1, prefix + d);
      })(start, 0, '');
      return out;
    }

    return { count, total, odds, sample, enumerate };
  }

  // ---------- Coach ----------

  const ENUM_LIMIT = 3000; // list every fitting number when there are at most this many
  const EVAL_SAMPLE = 2500; // otherwise judge guesses against this many random fitting numbers

  function fitsNotes(history, g) {
    for (const h of history) if (score(h.guess, g) !== h.score) return false;
    return true;
  }

  // Build the set used to judge guesses. Cached on the model so suggest and rate agree.
  function evalSet(model, rules, history) {
    if (model._eval) return model._eval;
    const seed = hashString(JSON.stringify([rules.length, rules.zero, history]));
    const rand = rng(seed);
    const list = model.enumerate(ENUM_LIMIT) || model.sample(EVAL_SAMPLE, rand);
    const L = rules.length;
    const flat = new Uint8Array(list.length * L);
    list.forEach((s, i) => { for (let j = 0; j < L; j++) flat[i * L + j] = s.charCodeAt(j) - 48; });
    model._eval = { list, flat, size: list.length, rand };
    return model._eval;
  }

  // Spread of answers a guess would get, measured on the judging set.
  function judge(model, rules, history, guess) {
    const L = rules.length;
    const E = evalSet(model, rules, history);
    const g = new Uint8Array(L);
    for (let j = 0; j < L; j++) g[j] = guess.charCodeAt(j) - 48;
    const buckets = new Array(L + 1).fill(0);
    for (let i = 0; i < E.size; i++) {
      let n = 0;
      const o = i * L;
      for (let j = 0; j < L; j++) if (E.flat[o + j] === g[j]) n++;
      buckets[n]++;
    }
    let entropy = 0;
    let sq = 0;
    for (const b of buckets) {
      if (!b) continue;
      const p = b / E.size;
      entropy -= p * Math.log2(p);
      sq += p * p;
    }
    return { entropy, expectedLeft: model.count * sq };
  }

  function suggest(model, rules, history) {
    if (!model.count) return null;
    if (model._best) return model._best;
    const L = rules.length;
    if (model.count === 1) {
      model._best = { guess: model.enumerate(1)[0], expectedLeft: 1, entropy: 0, answer: true };
      return model._best;
    }
    const E = evalSet(model, rules, history);
    const rand = rng(hashString('pool' + E.size + JSON.stringify(history)));
    const alpha = alphabet(rules);
    const pool = new Set();
    // Numbers that could be the answer.
    const step = Math.max(1, Math.floor(E.size / 250));
    for (let i = 0; i < E.size; i += step) pool.add(E.list[i]);
    // Mixes: each spot borrowed from a different possible answer.
    for (let t = 0; t < 350; t++) {
      let s = '';
      for (let j = 0; j < L; j++) s += E.list[Math.floor(rand() * E.size)][j];
      pool.add(s);
    }
    // Plain random numbers.
    for (let t = 0; t < 60; t++) {
      let s = '';
      for (let j = 0; j < L; j++) s += alpha[Math.floor(rand() * alpha.length)];
      pool.add(s);
    }
    let best = null;
    for (const g of pool) {
      const r = judge(model, rules, history, g);
      const fits = fitsNotes(history, g);
      // A guess that could be the answer might also win on the spot.
      const value = r.entropy + (fits ? Math.log2(model.count + 1) / model.count : 0);
      if (!best || value > best.value + 1e-12 || (Math.abs(value - best.value) <= 1e-12 && g < best.guess)) {
        best = { value, guess: g, expectedLeft: r.expectedLeft, entropy: r.entropy, answer: false };
      }
    }
    model._best = { guess: best.guess, expectedLeft: best.expectedLeft, entropy: best.entropy, answer: false };
    return model._best;
  }

  // How good is the player's own guess? strength runs 1 (tells you nothing) to 5 (as good as the coach's).
  function rate(model, rules, history, guess) {
    const fits = model.count > 0 && fitsNotes(history, guess);
    const repeat = history.some((h) => h.guess === guess);
    if (!model.count) return { fits: false, repeat, strength: 1, expectedLeft: 0 };
    const r = judge(model, rules, history, guess);
    const best = suggest(model, rules, history);
    let strength;
    if (model.count === 1) strength = guess === best.guess ? 5 : 1;
    else if (r.entropy < 1e-9) strength = 1;
    else {
      const ratio = best.entropy > 0 ? r.entropy / best.entropy : 1;
      strength = ratio >= 0.95 ? 5 : ratio >= 0.8 ? 4 : ratio >= 0.6 ? 3 : ratio >= 0.3 ? 2 : 1;
    }
    return { fits, repeat, strength, expectedLeft: r.expectedLeft };
  }

  // When no number fits the notes, which single score, if she'd said something else, would make them fit?
  // A full score is never offered: that guess would have won the game.
  function fixes(rules, history, limit = 4) {
    const out = [];
    history.forEach((h, i) => {
      for (let to = 0; to < rules.length; to++) {
        if (to === h.score) continue;
        const alt = history.map((x, j) => (j === i ? { guess: x.guess, score: to } : x));
        const count = createModel(rules, alt).count;
        if (count > 0) out.push({ index: i, from: h.score, to, count });
      }
    });
    out.sort((a, b) => Math.abs(a.to - a.from) - Math.abs(b.to - b.from) || a.index - b.index || a.to - b.to);
    return out.slice(0, limit);
  }

  const Solver = { score, rng, createModel, suggest, rate, fixes };
  if (typeof module !== 'undefined' && module.exports) module.exports = Solver;
  else root.Solver = Solver;
})(typeof self !== 'undefined' ? self : this);
