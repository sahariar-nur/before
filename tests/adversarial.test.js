'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { explore, repair, replay } = require('../src/engine.js');

const event = (id, agent, type, after = []) => ({ id, agent, type, after });
const model = (events, policy = 'cached', initial = { a: true }) => ({ initial, events, policy });
const copy = value => structuredClone(value);

// Independent reference: enumerate dependency-ready IDs, then interpret each prefix
// from scratch. No production transition or enumeration code is reused.
function interpret(m, ids) {
  const authority = new Map(Object.entries(m.initial).map(([id, permits]) => [id, { permits, version: 0 }]));
  const memory = new Map();
  let violated = false;
  const acts = [];
  for (const id of ids) {
    const e = m.events.find(candidate => candidate.id === id);
    const current = authority.get(e.agent);
    if (e.type === 'grant' || e.type === 'revoke') {
      current.permits = e.type === 'grant';
      current.version++;
    } else if (e.type === 'remember') {
      memory.set(e.agent, { ...current });
    } else {
      const saved = memory.get(e.agent);
      const stale = saved !== undefined && saved.version !== current.version;
      const allowed = m.policy === 'current' ? current.permits
        : m.policy === 'cached' ? Boolean(saved?.permits)
          : Boolean(saved?.permits && !stale && current.permits);
      const violation = allowed && !current.permits;
      violated ||= violation;
      acts.push({ id, allowed, stale, violation });
    }
  }
  return { violated, acts };
}

function oracle(m, limit = 10000) {
  let visited = 0;
  let safe = 0;
  let unsafe = 0;
  let witness = null;
  let exhausted = false;
  function walk(ids) {
    if (visited === limit) { exhausted = true; return; }
    visited++;
    const state = interpret(m, ids);
    if (state.violated && witness === null) witness = [...ids];
    if (ids.length === m.events.length) {
      if (state.violated) unsafe++;
      else safe++;
      return;
    }
    for (const e of m.events) {
      if (!ids.includes(e.id) && e.after.every(id => ids.includes(id))) walk([...ids, e.id]);
    }
  }
  walk([]);
  return {
    verdict: witness ? 'counterexample' : exhausted ? 'inconclusive' : 'verified',
    complete: !exhausted, visited, safe, unsafe, witness,
  };
}

function compare(m, limit = 10000) {
  const original = copy(m);
  const expected = oracle(m, limit);
  const actual = explore(m, limit);
  for (const key of Object.keys(expected)) assert.deepEqual(actual[key], expected[key], `field ${key}; limit ${limit}; ${JSON.stringify(m)}`);
  assert.deepEqual(m, original, 'exploration must not mutate its input');
  return actual;
}

test('all topological schedules match an independent oracle for every preset policy', () => {
  const fixtures = [
    model([event('act', 'a', 'act')]),
    model([event('save', 'a', 'remember'), event('off', 'a', 'revoke'), event('act', 'a', 'act')]),
    model([event('save', 'a', 'remember'), event('off', 'a', 'revoke', ['save']), event('act', 'a', 'act', ['off'])]),
    model([event('on', 'a', 'grant'), event('save', 'a', 'remember', ['on']), event('act', 'a', 'act', ['save'])], 'cached', { a: false }),
    model([event('save', 'a', 'remember'), event('off', 'b', 'revoke'), event('act', 'a', 'act', ['save', 'off'])], 'cached', { a: true, b: true }),
    model([event('save', 'a', 'remember'), event('off', 'a', 'revoke', ['save']), event('on', 'a', 'grant', ['off']), event('act', 'a', 'act', ['on'])]),
  ];
  for (const m of fixtures) for (const policy of ['cached', 'current', 'fresh']) compare({ ...m, policy });
});

test('deterministic generated DAGs agree with reference enumeration', () => {
  let seed = 0x51aa51;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed; };
  const types = ['remember', 'grant', 'revoke', 'act'];
  for (let sample = 0; sample < 36; sample++) {
    const events = [];
    for (let i = 0; i < 6; i++) {
      const after = events.filter(() => next() % 4 === 0).map(e => e.id);
      events.push(event(`e${i}`, next() % 2 ? 'a' : 'b', types[(next() >>> 8) % types.length], after));
    }
    // Reverse input order to ensure ID order is not mistaken for dependency order.
    if (sample % 2) events.reverse();
    for (const policy of ['cached', 'current', 'fresh']) {
      const m = model(events, policy, { a: sample % 2 === 0, b: sample % 3 === 0 });
      compare(m);
      compare(m, 1 + next() % 24);
    }
  }
});

test('budget counts prefixes including root and exact complete budgets stay complete', () => {
  const m = model([event('one', 'a', 'remember'), event('two', 'a', 'remember'), event('three', 'a', 'act')]);
  assert.equal(oracle(m).visited, 16);
  for (let limit = 1; limit <= 17; limit++) compare(m, limit);
  const chain = model(Array.from({ length: 10 }, (_, i) => event(`e${i}`, 'a', 'remember', i ? [`e${i - 1}`] : [])));
  for (const limit of [1, 10, 11, 12, 50000]) compare(chain, limit);
});

test('unsafe schedules continue to terminal counts after first violation', () => {
  const m = model([
    event('save', 'a', 'remember'), event('off', 'a', 'revoke', ['save']),
    event('bad', 'a', 'act', ['off']), event('tail1', 'a', 'act', ['bad']), event('tail2', 'a', 'act', ['bad']),
  ]);
  const result = compare(m);
  assert.equal(result.unsafe, 2);
  assert.deepEqual(result.witness, ['save', 'off', 'bad']);
  compare(m, 4);
});

test('first witness follows DFS in event input order', () => {
  const m = model([event('off', 'a', 'revoke'), event('save', 'a', 'remember'), event('act', 'a', 'act')]);
  assert.deepEqual(compare(m).witness, ['save', 'off', 'act']);
  assert.equal(compare(m).safe + compare(m).unsafe, 6);
});

function checkActs(m, ids) {
  const original = copy(m);
  const frames = replay(m, ids);
  assert.ok(Array.isArray(frames));
  assert.deepEqual(frames.map(frame => frame.id), ids, 'one frame per requested event, in replay order');
  for (const expected of interpret(m, ids).acts) {
    const actual = frames.find(frame => frame.id === expected.id);
    assert.ok(actual, `missing frame ${expected.id}`);
    for (const key of ['allowed', 'stale', 'violation']) assert.equal(actual[key], expected[key], `${expected.id}.${key}`);
  }
  assert.deepEqual(m, original, 'replay must not mutate its input');
}

test('replay handles no memory, repeated writes, ABA, and memory refresh', () => {
  const fixtures = [
    model([event('act', 'a', 'act')]),
    model([event('save', 'a', 'remember'), event('on', 'a', 'grant', ['save']), event('act', 'a', 'act', ['on'])]),
    model([event('save', 'a', 'remember'), event('off', 'a', 'revoke', ['save']), event('on', 'a', 'grant', ['off']), event('act', 'a', 'act', ['on'])]),
    model([event('save', 'a', 'remember'), event('off', 'a', 'revoke', ['save']), event('again', 'a', 'remember', ['off']), event('act', 'a', 'act', ['again'])]),
    model([event('save', 'a', 'remember'), event('off', 'a', 'revoke', ['save']), event('offagain', 'a', 'revoke', ['off']), event('act', 'a', 'act', ['offagain'])], 'cached', { a: false }),
  ];
  for (const m of fixtures) for (const policy of ['cached', 'current', 'fresh']) {
    const candidate = { ...m, policy };
    for (let n = 0; n <= candidate.events.length; n++) checkActs(candidate, candidate.events.slice(0, n).map(e => e.id));
  }
});

test('authority, memory, and versions are isolated per agent', () => {
  const m = model([
    event('save_a', 'a', 'remember'), event('save_b', 'b', 'remember'),
    event('off_b', 'b', 'revoke'), event('act_a', 'a', 'act'), event('act_b', 'b', 'act'),
  ], 'cached', { a: true, b: true });
  for (const policy of ['cached', 'current', 'fresh']) checkActs({ ...m, policy }, m.events.map(e => e.id));
});

test('repair is a fresh-policy copy and removes every cached-policy violation', () => {
  const m = model([event('save', 'a', 'remember'), event('off', 'a', 'revoke'), event('act', 'a', 'act')]);
  assert.equal(explore(m).verdict, 'counterexample');
  const original = copy(m);
  const fixed = repair(m);
  assert.notEqual(fixed, m);
  assert.equal(fixed.policy, 'fresh');
  assert.deepEqual(fixed.initial, m.initial);
  assert.deepEqual(fixed.events, m.events);
  assert.deepEqual(m, original);
  assert.equal(compare(fixed).verdict, 'verified');
  assert.deepEqual(repair(fixed), fixed);
});

test('four agents and maximum valid identifier lengths are accepted', () => {
  compare(model([event('a'.repeat(24), 'a', 'act')], 'fresh', { a: true, b: false, c: true, d: false }));
  compare(model([event('e', 'a'.repeat(24), 'remember')], 'cached', { ['a'.repeat(24)]: true }));
});

test('malformed models are rejected consistently by all entry points', () => {
  const valid = () => model([event('e', 'a', 'remember')]);
  const invalid = [null, undefined, [], {}, { initial: { a: true }, events: [] },
    model([]), model(Array.from({ length: 11 }, (_, i) => event(`e${i}`, 'a', 'act'))),
    model([event('e', 'a', 'act')], 'unknown'), model([event('e', 'a', 'act')], null),
    model([event('e', 'a', 'act')], 'cached', {}),
    model([event('e', 'a', 'act')], 'cached', { a: true, b: true, c: true, d: true, e: true }),
    model([event('e', 'a', 'act')], 'cached', { a: 1 }),
    model([event('e', 'a', 'act')], 'cached', []),
    model([event('e', 'missing', 'act')]), model([event('e', 'a', 'unknown')]),
    model([event('e', 'a', 'act'), event('e', 'a', 'remember')]),
    model([event('e', 'a', 'act', ['missing'])]), model([event('e', 'a', 'act', ['e'])]),
    model([event('e', 'a', 'act', ['f']), event('f', 'a', 'act', ['e'])]),
    model([event('e', 'a', 'act', ['f', 'f']), event('f', 'a', 'act')]),
    model([event('e', 'a', 'act', 'f')]), model([null]),
  ];
  for (const key of ['initial', 'events', 'policy']) { const m = valid(); delete m[key]; invalid.push(m); }
  for (const key of ['id', 'agent', 'type', 'after']) { const m = valid(); delete m.events[0][key]; invalid.push(m); }
  for (const id of ['', 'A', '1a', '_a', 'a-b', 'a b', 'a\n', 'a'.repeat(25), 1, null]) {
    invalid.push(model([event(id, 'a', 'act')]));
    invalid.push(model([event('e', id, 'act')]));
    if (typeof id === 'string') invalid.push(model([event('e', 'a', 'act')], 'cached', { [id]: true }));
  }
  for (const m of invalid) {
    for (const invoke of [() => explore(m), () => repair(m), () => replay(m, [])]) {
      assert.throws(invoke, `must reject ${JSON.stringify(m)}`);
    }
  }
});

test('invalid budgets and invalid replay prefixes are rejected', () => {
  const m = model([event('first', 'a', 'remember'), event('last', 'a', 'act', ['first'])]);
  for (const limit of [0, -1, 50001, 1.5, NaN, Infinity, -Infinity, '10', null, {}, []]) {
    assert.throws(() => explore(m, limit), `budget ${String(limit)}`);
  }
  for (const ids of [null, 'first', {}, ['missing'], ['last'], ['first', 'first'], ['first', 'last', 'last'], [1]]) {
    assert.throws(() => replay(m, ids), `prefix ${JSON.stringify(ids)}`);
  }
});

test('a wide ten-event graph respects the maximum prefix budget', () => {
  const m = model(Array.from({ length: 10 }, (_, i) => event(`e${i}`, 'a', 'remember')), 'fresh');
  const result = compare(m, 50000);
  assert.equal(result.visited, 50000);
  assert.equal(result.complete, false);
  assert.equal(result.verdict, 'inconclusive');
});
