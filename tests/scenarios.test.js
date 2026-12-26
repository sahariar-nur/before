'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { explore, replay, repair } = require('../src/engine.js');
const { revoked, race } = require('../src/scenarios.js');

test('the revoked export retains a stale snapshot, then repair blocks only the decision', () => {
  const r = explore(revoked);
  assert.deepEqual(r.witness, ['grant', 'recall', 'revoke', 'export']);
  assert.equal(r.visited, 5);
  const original = replay(revoked, r.witness).at(-1);
  const fixed = replay(repair(revoked), r.witness).at(-1);
  assert.deepEqual(original.authority, { permit: false, version: 2 });
  assert.deepEqual(original.memory, { permit: true, version: 1 });
  assert.deepEqual(fixed.state, original.state);
  assert.deepEqual([original.allowed, fixed.allowed, fixed.stale], [true, false, true]);
  assert.equal(explore(repair(revoked), 4).verdict, 'inconclusive');
  assert.equal(explore(repair(revoked), 5).verdict, 'verified');
});

test('order race preserves the permitted export while stopping the revoked export', () => {
  const r = explore(race);
  assert.deepEqual([r.visited, r.safe, r.unsafe], [8, 1, 1]);
  const check = order => replay(repair(race), order).find(f => f.id === 'export').allowed;
  assert.equal(check(r.safeOrder), true);
  assert.equal(check(r.unsafeOrder), false);
  assert.deepEqual(explore(repair(race)).safe, 2);
  assert.equal(explore(race, 5).verdict, 'inconclusive');
  assert.equal(explore(race, 6).verdict, 'counterexample');
});

test('all 32 custom policies match every reachable truth-table row and freshness option', () => {
  for (let mask = 0; mask < 16; mask++) for (const requireFresh of [false, true]) {
    const decisions = [1, 2, 4, 8].map(bit => Boolean(mask & bit));
    for (const cached of [true, false, null]) for (const changed of [true, false, null]) {
      const types = [...(cached === null ? [] : ['remember']),
        ...(changed === null ? [] : [changed ? 'grant' : 'revoke']), 'act'];
      const events = types.map((type, i) => ({ type, agent: 'a', id: type, after: types.slice(0, i) }));
      const model = { events, initial: { a: !!cached }, policy: { decisions, requireFresh } };
      const authority = changed ?? !!cached;
      const allow = decisions[(cached ? 2 : 0) + Number(authority)] &&
        (!requireFresh || (cached !== null && changed === null));
      assert.equal(replay(model, types).at(-1).allowed, allow);
      assert.equal(explore(model).unsafe, Number(allow && !authority));
    }
  }
});

test('invalid truth tables and sparse arrays fail before exploration', () => {
  for (const decisions of [[], new Array(4), [true, false, 1, false], '1111']) {
    assert.throws(() => explore({ ...race, policy: { decisions, requireFresh: true } }));
  }
  assert.throws(() => replay(race, new Array(1)));
});
