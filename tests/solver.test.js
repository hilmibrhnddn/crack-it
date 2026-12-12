'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Solver = require('../solver.js');

// ---- Independent brute-force oracle (small lengths only) ----
function allNumbers(rules) {
  const digits = rules.zero ? '0123456789' : '123456789';
  let out = [''];
  for (let i = 0; i < rules.length; i++) {
    const next = [];
    for (const p of out) for (const d of digits) next.push(p + d);
    out = next;
  }
  return out;
}
function exact(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) n++;
  return n;
}
function bruteConsistent(rules, history) {
  return allNumbers(rules).filter((s) => history.every((h) => exact(h.guess, s) === h.score));
}
function randomNumber(rules, rand) {
  const digits = rules.zero ? '0123456789' : '123456789';
  let s = '';
  for (let i = 0; i < rules.length; i++) s += digits[Math.floor(rand() * digits.length)];
  return s;
}
function randomHistory(rules, rand, turns) {
  const secret = randomNumber(rules, rand);
  const history = [];
  for (let t = 0; t < turns; t++) {
    const guess = randomNumber(rules, rand);
    history.push({ guess, score: exact(guess, secret) });
  }
  return { secret, history };
}

// ---- score ----
test('score counts digits that are right and in the right spot', () => {
  assert.equal(Solver.score('683921', '683916'), 4);
  assert.equal(Solver.score('1111', '1211'), 3);
  assert.equal(Solver.score('0000', '1234'), 0);
  assert.equal(Solver.score('5270491', '5270491'), 7);
});

// ---- counting ----
test('with no guesses every number is possible', () => {
  assert.equal(Solver.createModel({ length: 4, zero: true }, []).count, 10000);
  assert.equal(Solver.createModel({ length: 4, zero: false }, []).count, 6561);
  assert.equal(Solver.createModel({ length: 9, zero: true }, []).count, 1e9);
});

test('counts hand-checked small cases', () => {
  const r = { length: 3, zero: true };
  assert.equal(Solver.createModel(r, [{ guess: '000', score: 0 }]).count, 729);
  assert.equal(Solver.createModel(r, [{ guess: '123', score: 3 }]).count, 1);
  assert.equal(Solver.createModel(r, [{ guess: '123', score: 1 }]).count, 243);
  assert.equal(Solver.createModel(r, [{ guess: '123', score: 2 }]).count, 27);
});

test('count matches brute force on random games', () => {
  const rand = Solver.rng(42);
  for (const zero of [true, false]) {
    for (let g = 0; g < 25; g++) {
      const rules = { length: 4, zero };
      const { history } = randomHistory(rules, rand, 1 + (g % 6));
      const want = bruteConsistent(rules, history).length;
      assert.equal(Solver.createModel(rules, history).count, want, JSON.stringify(history));
    }
  }
});

test('contradicting scores leave nothing possible', () => {
  const r = { length: 3, zero: true };
  const m = Solver.createModel(r, [{ guess: '123', score: 3 }, { guess: '123', score: 2 }]);
  assert.equal(m.count, 0);
});

// ---- odds per spot ----
test('odds show locked and ruled-out digits', () => {
  const r = { length: 3, zero: true };
  const locked = Solver.createModel(r, [{ guess: '123', score: 3 }]).odds;
  assert.equal(locked[0][1], 1);
  assert.equal(locked[0][2], 0);
  assert.equal(locked[2][3], 1);
  const none = Solver.createModel(r, [{ guess: '000', score: 0 }]).odds;
  for (let j = 0; j < 3; j++) {
    assert.equal(none[j][0], 0);
    assert.ok(Math.abs(none[j][5] - 1 / 9) < 1e-12);
  }
});

test('odds match brute force on random games', () => {
  const rand = Solver.rng(7);
  for (let g = 0; g < 15; g++) {
    const rules = { length: 4, zero: g % 2 === 0 };
    const { history } = randomHistory(rules, rand, 2 + (g % 4));
    const set = bruteConsistent(rules, history);
    const odds = Solver.createModel(rules, history).odds;
    for (let j = 0; j < 4; j++) {
      for (let d = 0; d < 10; d++) {
        const want = set.filter((s) => s[j] === String(d)).length / set.length;
        assert.ok(Math.abs(odds[j][d] - want) < 1e-9, `spot ${j} digit ${d}: ${odds[j][d]} vs ${want}`);
      }
    }
  }
});

test('when 0 is not allowed its odds are always 0', () => {
  const odds = Solver.createModel({ length: 3, zero: false }, []).odds;
  for (let j = 0; j < 3; j++) assert.equal(odds[j][0], 0);
});

// ---- listing and sampling ----
test('enumerate lists exactly the numbers that fit', () => {
  const rand = Solver.rng(3);
  for (let g = 0; g < 10; g++) {
    const rules = { length: 4, zero: true };
    const { history } = randomHistory(rules, rand, 3 + (g % 3));
    const want = bruteConsistent(rules, history).sort();
    const got = Solver.createModel(rules, history).enumerate(20000);
    assert.deepEqual(got.slice().sort(), want);
  }
});

test('enumerate gives up when too many numbers fit', () => {
  assert.equal(Solver.createModel({ length: 5, zero: true }, []).enumerate(100), null);
});

test('samples always fit the notes and never use a banned 0', () => {
  const rules = { length: 5, zero: false };
  const history = [{ guess: '12345', score: 2 }, { guess: '55511', score: 1 }];
  const m = Solver.createModel(rules, history);
  const samples = m.sample(500, Solver.rng(1));
  assert.equal(samples.length, 500);
  for (const s of samples) {
    assert.ok(!s.includes('0'));
    for (const h of history) assert.equal(exact(h.guess, s), h.score);
  }
});

test('samples are spread evenly over what fits', () => {
  // Only 121, 110 and 220 fit these notes (worked out by hand).
  const rules = { length: 3, zero: true };
  const history = [{ guess: '120', score: 2 }, { guess: '999', score: 0 }, { guess: '888', score: 0 },
    { guess: '777', score: 0 }, { guess: '666', score: 0 }, { guess: '555', score: 0 },
    { guess: '444', score: 0 }, { guess: '333', score: 0 }, { guess: '002', score: 0 }];
  const fits = bruteConsistent(rules, history);
  const m = Solver.createModel(rules, history);
  assert.equal(m.count, fits.length);
  const tally = {};
  for (const s of m.sample(fits.length * 1000, Solver.rng(9))) tally[s] = (tally[s] || 0) + 1;
  for (const f of fits) assert.ok(tally[f] > 800 && tally[f] < 1200, `${f}: ${tally[f]}`);
});

// ---- coach ----
test('coach names the answer once only one number fits', () => {
  const rules = { length: 3, zero: true };
  const m = Solver.createModel(rules, [{ guess: '123', score: 3 }]);
  assert.equal(Solver.suggest(m, rules, []).guess, '123');
});

test('coach suggestion follows the rules', () => {
  const rules = { length: 6, zero: false };
  const history = [{ guess: '123456', score: 1 }];
  const s = Solver.suggest(Solver.createModel(rules, history), rules, history);
  assert.match(s.guess, /^[1-9]{6}$/);
  assert.ok(s.expectedLeft > 0 && s.expectedLeft < Solver.createModel(rules, history).count);
});

test('coach beats an all-same-digit opener', () => {
  const rules = { length: 5, zero: true };
  const m = Solver.createModel(rules, []);
  const best = Solver.suggest(m, rules, []);
  const naive = Solver.rate(m, rules, [], '11111');
  assert.ok(best.expectedLeft < naive.expectedLeft, `${best.expectedLeft} vs ${naive.expectedLeft}`);
});

test('coach gives the same advice for the same notes', () => {
  const rules = { length: 7, zero: true };
  const history = [{ guess: '1234567', score: 1 }, { guess: '5551111', score: 2 }];
  const m = Solver.createModel(rules, history);
  assert.equal(Solver.suggest(m, rules, history).guess, Solver.suggest(m, rules, history).guess);
});

test('following the coach cracks short numbers in a sensible number of turns', () => {
  const rand = Solver.rng(2024);
  const rules = { length: 4, zero: true };
  let total = 0;
  for (let g = 0; g < 12; g++) {
    const secret = randomNumber(rules, rand);
    const history = [];
    let turns = 0;
    while (true) {
      turns++;
      assert.ok(turns <= 16, `secret ${secret} not found in 16 turns`);
      const m = Solver.createModel(rules, history);
      const guess = Solver.suggest(m, rules, history).guess;
      const score = exact(guess, secret);
      if (score === rules.length) break;
      history.push({ guess, score });
    }
    total += turns;
  }
  // A slow reference coach that tries all 10,000 guesses every turn averages 10.6 turns
  // on 4-digit games, so ~10 is what good play looks like here.
  assert.ok(total / 12 <= 11.5, `average ${total / 12}`);
});

// ---- rating the player's own guess ----
test('rate says whether a guess fits the notes', () => {
  const rules = { length: 3, zero: true };
  const history = [{ guess: '123', score: 2 }];
  const m = Solver.createModel(rules, history);
  assert.equal(Solver.rate(m, rules, history, '124').fits, true);
  assert.equal(Solver.rate(m, rules, history, '456').fits, false);
});

test('rate flags a guess already made', () => {
  const rules = { length: 3, zero: true };
  const history = [{ guess: '123', score: 2 }];
  const m = Solver.createModel(rules, history);
  assert.equal(Solver.rate(m, rules, history, '123').repeat, true);
  assert.equal(Solver.rate(m, rules, history, '124').repeat, false);
});

test('rate gives the coach pick a top strength and a wasted guess the lowest', () => {
  const rules = { length: 5, zero: true };
  const history = [{ guess: '12345', score: 0 }];
  const m = Solver.createModel(rules, history);
  const best = Solver.suggest(m, rules, history).guess;
  assert.equal(Solver.rate(m, rules, history, best).strength, 5);
  // Every digit here is already ruled out in its spot: the answer is certain to be 0.
  assert.equal(Solver.rate(m, rules, history, '12345').strength, 1);
});

// ---- speed on the biggest games ----
test('nine-digit games stay fast', () => {
  const rand = Solver.rng(5);
  const rules = { length: 9, zero: true };
  const { history } = randomHistory(rules, rand, 12);
  const t0 = Date.now();
  const m = Solver.createModel(rules, history);
  const s = Solver.suggest(m, rules, history);
  const ms = Date.now() - t0;
  assert.ok(m.count > 0);
  assert.match(s.guess, /^[0-9]{9}$/);
  assert.ok(ms < 4000, `took ${ms} ms`);
});
