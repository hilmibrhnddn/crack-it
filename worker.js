/* Runs the coach off the main thread so taps and animations never stutter. */
importScripts('solver.js');

let cache = { key: null, model: null };

function modelFor(rules, history) {
  const key = JSON.stringify([rules, history]);
  if (cache.key !== key) cache = { key, model: Solver.createModel(rules, history) };
  return cache.model;
}

self.onmessage = function (e) {
  const { id, type, rules, history, guess } = e.data;
  const model = modelFor(rules, history);
  if (type === 'analyze') {
    self.postMessage({
      id,
      count: model.count,
      total: model.total,
      odds: model.odds,
      suggestion: Solver.suggest(model, rules, history),
      fixes: model.count ? [] : Solver.fixes(rules, history)
    });
  } else if (type === 'rate') {
    self.postMessage({ id, rating: Solver.rate(model, rules, history, guess) });
  }
};
