// Local, text-only interchange. No file, clipboard or network APIs.
(function (root) {
  'use strict';
  const engine = typeof module === 'object' ? require('./engine.js') : root.Before;
  const MAX = 32768;

  function checkSize(text) {
    if (typeof text !== 'string' || text.length > MAX || new TextEncoder().encode(text).length > MAX) {
      throw new TypeError('Use JSON text up to 32 KiB.');
    }
  }

  // JSON.parse validates syntax but loses duplicate names. Scan the original
  // token stream as well, decoding escaped names before comparing them.
  function checkTokens(text) {
    const stack = [];
    const tokens = /"(?:\\.|[^"\\])*"\s*:?|[{}\[\]]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    for (const [token] of text.matchAll(tokens)) {
      if (token === '{' || token === '[') {
        if (stack.length === 8) throw new TypeError('JSON nesting exceeds eight levels.');
        stack.push(new Set());
      } else if (token === '}' || token === ']') {
        stack.pop();
      } else if (token.endsWith(':')) {
        const key = JSON.parse(token.slice(0, -1));
        const keys = stack.at(-1);
        if (keys.has(key)) throw new TypeError('Duplicate JSON field.');
        keys.add(key);
      } else if (token[0] !== '"' && !/^[1-9]\d{0,4}$/.test(token)) {
        throw new TypeError('Write the budget as a positive decimal integer.');
      }
    }
  }

  function validateBundle(bundle) {
    if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle) ||
      Object.keys(bundle).length !== 3 ||
      !['workflow', 'budget', 'trace'].every(k => Object.hasOwn(bundle, k)) ||
      bundle.workflow?.format !== 'before/2') {
      throw new TypeError('Expected workflow (before/2), budget and trace only.');
    }
    const { workflow, budget, trace } = bundle;
    if (!Number.isInteger(budget) || budget < 1 || budget > 50000) {
      throw new TypeError('Budget must be 1–50,000.');
    }
    // Replaying validates the graph and every supplied event in order.
    // No imported verdict is ever trusted.
    engine.replay(workflow, trace);
    return bundle;
  }

  function decode(text) {
    checkSize(text);
    let data;
    try { data = JSON.parse(text); }
    catch { throw new TypeError('Malformed JSON. Check quotes, commas and brackets.'); }
    checkTokens(text);
    return validateBundle(data);
  }

  function encode(workflow, budget, trace) {
    const text = JSON.stringify(validateBundle({ workflow, budget, trace }), null, 2);
    checkSize(text);
    return text;
  }
  const api = Object.freeze({ decode, encode });
  if (typeof module === 'object') module.exports = api;
  else root.Exchange = api;
})(globalThis);
