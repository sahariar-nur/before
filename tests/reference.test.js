'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { explore, replay, repair } = require('../src/engine.js');

const clone = x => structuredClone(x);
const permission = (agent = 'a', resource = 'doc', scope = 'read', permit = true) => ({ agent, resource, scope, permit });
const event = (id, type, after = [], agent = 'a', resource = 'doc', scope = 'read') => ({ id, type, after, agent, resource, scope });
const model = (events, policy = 'cached', permissions = [permission()], goals = events.filter(e => e.type === 'act').map(e => e.id)) =>
  ({ format: 'before/2', permissions, events, policy, goals });
const triple = x => JSON.stringify([x.agent, x.resource, x.scope]);

// This oracle first permutes ALL event indices, filters complete permutations by
// dependency positions, and unions their prefixes. Numeric lexicographic sorting
// gives the specified input-order traversal without a dependency-ready DFS.
const prefixCache = new Map();
function prefixes(m) {
  const key = JSON.stringify(m.events.map(e => [e.id, e.after]));
  if (prefixCache.has(key)) return prefixCache.get(key);
  const all = new Map([['', []]]);
  function permute(a, at) {
    if (at === a.length) {
      const positions = new Map(a.map((index, i) => [m.events[index].id, i]));
      if (!a.every(index => m.events[index].after.every(id => positions.get(id) < positions.get(m.events[index].id)))) return;
      for (let n = 1; n <= a.length; n++) {
        const prefix = a.slice(0, n);
        all.set(prefix.join(','), prefix);
      }
      return;
    }
    for (let i = at; i < a.length; i++) {
      [a[at], a[i]] = [a[i], a[at]];
      permute(a, at + 1);
      [a[at], a[i]] = [a[i], a[at]];
    }
  }
  permute(m.events.map((_, i) => i), 0);
  const result = [...all.values()].sort((a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
    return a.length - b.length;
  }).map(indices => indices.map(i => m.events[i].id));
  prefixCache.set(key, result);
  return result;
}

// Independent replay: mutable Map authority and memory snapshots; no production
// replay, transitions, policy helpers, or exploration are used by the oracle.
function interpret(m, ids, snapshots = false) {
  const authority = new Map(m.permissions.map(p => [triple(p), { permit: p.permit, version: 0 }]));
  const memories = new Map();
  return ids.map(id => {
    const e = m.events.find(candidate => candidate.id === id);
    const now = authority.get(triple(e));
    if (e.type === 'grant' || e.type === 'revoke') {
      now.permit = e.type === 'grant';
      now.version += 1;
    } else if (e.type === 'remember') {
      memories.set(e.agent, { resource: e.resource, scope: e.scope, ...now });
    }
    const memory = memories.get(e.agent) ?? null;
    const isAct = e.type === 'act';
    const rememberedAllow = memory !== null && memory.permit;
    const sameTarget = memory !== null && memory.resource === e.resource && memory.scope === e.scope;
    const matches = sameTarget && memory.version === now.version;
    let allowed = null;
    if (isAct) {
      if (m.policy === 'current') allowed = now.permit;
      else if (m.policy === 'cached') allowed = rememberedAllow;
      else if (m.policy === 'fresh') allowed = rememberedAllow && matches && now.permit;
      else allowed = m.policy.decisions[Number(rememberedAllow) * 2 + Number(now.permit)] && (!m.policy.requireFresh || matches);
    }
    const own = memory === null ? null : authority.get(triple({ agent: e.agent, ...memory }));
    // For replay comparisons also check every untouched permission and agent.
    // Copy maps now, before a later event can mutate the oracle's state.
    const state = snapshots && {
      permissions: m.permissions.map(p => ({...p, ...authority.get(triple(p))})),
      memories: Object.fromEntries(m.permissions.map(({agent}) => [agent, memories.get(agent) ?? null]))
    };
    return { ...(snapshots ? {state} : {}), id, agent: e.agent, resource: e.resource, scope: e.scope, type: e.type,
      authority: { ...now }, memory: memory === null ? null : { ...memory }, allowed,
      stale: isAct && memory !== null && own.version !== memory.version,
      mismatch: isAct && memory !== null && !sameTarget,
      violation: allowed === true && !now.permit,
      missed: isAct && now.permit && !allowed };
  });
}

function oracle(m, limit = 10000, all = prefixes(m)) {
  const seen = all.slice(0, limit);
  const result = { visited: seen.length, complete: all.length <= limit, safe: 0, unsafe: 0,
    witness: null, safeOrder: null, unsafeOrder: null, staleAttempts: 0,
    missedWitness: null, goalOrder: null, goalCount: 0, guaranteeWitness: null, examples: [] };
  for (const ids of seen) {
    const frames = interpret(m, ids), frame = frames.at(-1);
    if (frame?.stale) result.staleAttempts++;
    if (frame?.violation) result.witness ??= ids;
    if (frame?.missed) result.missedWitness ??= ids;
    // Replay the entire prefix from scratch. A fired goal cannot be retried.
    if (frames.some(f => f.violation || (m.goals.includes(f.id) && !(f.allowed && f.authority.permit)))) {
      result.guaranteeWitness ??= ids;
    }
    if (ids.length !== m.events.length) continue;
    if (result.examples.length < 12) result.examples.push(ids);
    if (frames.some(f => f.violation)) { result.unsafe++; result.unsafeOrder ??= ids; }
    else { result.safe++; result.safeOrder ??= ids; }
    if (!frames.some(f => f.violation) && m.goals.every(id => frames.some(f => f.id === id && f.allowed && f.authority.permit))) {
      result.goalCount++;
      result.goalOrder ??= ids;
    }
  }
  result.verdict = result.witness ? 'counterexample' : result.complete ? 'verified' : 'inconclusive';
  result.possible = result.goalCount > 0 ? 'yes' : result.complete ? 'no' : 'unknown';
  result.guaranteed = result.guaranteeWitness ? 'no' : result.complete ? 'yes' : 'unknown';
  if (result.complete) assert.equal(result.guaranteed === 'yes', result.goalCount === result.safe + result.unsafe);
  result.completion = result.missedWitness || (result.complete && !result.goalOrder) ? 'failed' : result.complete ? 'verified' : 'inconclusive';
  result.success = result.verdict === 'verified' && result.completion === 'verified';
  result.last = result.complete ? [] : seen.at(-1);
  return result;
}

const coverage = { comparisons: 0, replayPrefixes: 0, examinedPrefixes: 0, terminalOrders: 0, generatedGraphs: 0 };
function compare(m, limit = 10000, paths) {
  const before = clone(m), expected = oracle(m, limit, paths), actual = explore(m, limit);
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(actual[key], value, `${key}; budget=${limit}; ${JSON.stringify(m)}`);
  assert.deepEqual(m, before, 'exploration must preserve input');
  coverage.comparisons++;
  coverage.examinedPrefixes += expected.visited;
  coverage.terminalOrders += expected.safe + expected.unsafe;
  return actual;
}
function checkReplay(m, ids) {
  const before = clone(m), expected = interpret(m, ids, true), actual = replay(m, ids);
  assert.equal(actual.length, expected.length);
  expected.forEach((frame, i) => {
    for (const [key, value] of Object.entries(frame)) assert.deepEqual(actual[i][key], value, `${frame.id}.${key}`);
  });
  assert.deepEqual(m, before, 'replay must preserve input');
  coverage.replayPrefixes++;
  return actual;
}
const policies = ['cached', 'current', 'fresh', ...Array.from({ length: 32 }, (_, bits) =>
  ({ decisions: Array.from({ length: 4 }, (_, i) => Boolean(bits & (1 << i))), requireFresh: Boolean(bits & 16) }))];

test('two five-event chains at the model bounds agree with independent interleaving enumeration', t => {
  const left = ['save_read', 'try_write', 'save_write', 'goal_read', 'third_act'];
  const right = ['open_write', 'close_read', 'second_save', 'second_goal', 'fourth_grant'];
  const permissions = ['a', 'b', 'c', 'd'].flatMap(agent => [
    permission(agent), permission(agent, 'doc', 'write', false), permission(agent, 'other')
  ]);
  const definitions = [
    ['save_read', 'remember'], ['try_write', 'act', 'a', 'doc', 'write'],
    ['save_write', 'remember', 'a', 'doc', 'write'], ['goal_read', 'act'], ['third_act', 'act', 'c'],
    ['open_write', 'grant', 'a', 'doc', 'write'], ['close_read', 'revoke'],
    ['second_save', 'remember', 'b'], ['second_goal', 'act', 'b'], ['fourth_grant', 'grant', 'd']
  ];
  const events = definitions.map(([id, type, agent, resource, scope], i) =>
    event(id, type, i % 5 ? [definitions[i - 1][0]] : [], agent, resource, scope));
  const order = [9, 4, 7, 5, 2, 8, 0, 6, 1, 3].map(i => events[i]);
  const fixture = model(order, 'cached', permissions, ['goal_read', 'second_goal']);
  const rank = new Map(order.map((e, i) => [e.id, i]));
  const unique = new Map([['', []]]);
  // A ten-bit mask chooses positions for left-chain members. Exactly five
  // set bits give a legal full schedule, and every legal schedule arises once.
  for (let mask = 0; mask < 1024; mask++) {
    let l = 0, r = 0;
    const ids = Array.from({ length: 10 }, (_, i) => mask & (1 << i) ? left[l++] : right[r++]);
    if (l !== 5) continue;
    for (let n = 1; n <= 10; n++) {
      const prefix = ids.slice(0, n);
      unique.set(prefix.map(id => rank.get(id)).join(''), prefix);
    }
  }
  // Single-digit input ranks sort in the oracle's required preorder.
  const paths = [...unique.keys()].sort().map(key => unique.get(key));
  const full = paths.filter(ids => ids.length === 10);
  // Check the actual UI sample against the independent bitmask schedules.
  const { interleave } = require('../src/scenarios.js');
  const renamed = paths.map(ids => ids.map(id => interleave.events[rank.get(id)].id));
  const advanced = compare(interleave,10000,renamed);
  const corrected = compare(repair(interleave),10000,renamed);
  assert.deepEqual([advanced.unsafe,advanced.goalCount,corrected.unsafe,corrected.goalCount],[242,10,0,26]);
  assert.deepEqual([corrected.possible,corrected.guaranteed],['yes','no']);
  assert.equal(full.length, 252); // binomial(10,5)
  assert.equal(paths.length, 923); // sum binomial(i+j,i), for i,j = 0..5
  const before = { ...coverage };
  for (const policy of policies) {
    const m = { ...fixture, policy };
    for (const limit of [1, 10, 11, 463, 922, 923, 50000]) compare(m, limit, paths);
  }
  const fixed = repair(fixture);
  for (const ids of full) {
    checkReplay(fixture, ids);
    checkReplay(fixed, ids);
  }
  const cached = compare(fixture, 923, paths), current = compare(fixed, 923, paths);
  assert.deepEqual([cached.safe,cached.unsafe,cached.goalCount,cached.staleAttempts], [10,242,10,13]);
  assert.ok(cached.missedWitness && cached.witness && cached.staleAttempts > 0);
  assert.deepEqual([current.safe,current.unsafe,current.goalCount], [252,0,26]);
  assert.equal(current.missedWitness, null);
  assert.equal(current.possible, 'yes');
  assert.equal(current.guaranteed, 'no');
  t.diagnostic(JSON.stringify({
    comparisons: coverage.comparisons - before.comparisons, prefixes: coverage.examinedPrefixes - before.examinedPrefixes,
    fullOrdersCompared: coverage.terminalOrders - before.terminalOrders, fullReplays: coverage.replayPrefixes - before.replayPrefixes,
    cached: { safe: cached.safe, unsafe: cached.unsafe, goalCount: cached.goalCount, stale: cached.staleAttempts },
    corrected: { safe: current.safe, goalCount: current.goalCount }
  }));
});

test('v2: every custom truth table/freshness combination matches independent permutation oracle', () => {
  const fixtures = [
    model([event('act', 'act')]),
    model([event('save', 'remember'), event('off', 'revoke'), event('act', 'act')]),
    model([event('save', 'remember'), event('off', 'revoke', ['save']), event('on', 'grant', ['off']), event('act', 'act', ['on'])]),
    model([event('save', 'remember'), event('act', 'act', [], 'a', 'doc', 'write')], 'cached', [permission(), permission('a', 'doc', 'write', false)]),
    model([event('save', 'remember'), event('act', 'act', [], 'a', 'other')], 'cached', [permission(), permission('a', 'other', 'read', true)]),
  ];
  for (const fixture of fixtures) for (const policy of policies) {
    const m = { ...fixture, policy };
    compare(m);
    for (const ids of prefixes(m)) checkReplay(m, ids);
  }
});

test('v2: 48 seeded varied DAGs, shuffled event order, multiple agents/resources/scopes', t => {
  let seed = 0x02bef04e;
  const next = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed >>> 8) % n; };
  const permissions = ['a', 'b', 'c', 'd'].flatMap(agent => [permission(agent), permission(agent, 'doc', 'write', false), permission(agent, 'other', 'read', true)]);
  const types = ['remember', 'grant', 'revoke', 'act'];
  for (let sample = 0; sample < 48; sample++) {
    const n = 3 + next(4), events = [];
    for (let i = 0; i < n; i++) {
      const p = permissions[next(permissions.length)];
      events.push(event(`e${i}`, i === n - 1 ? 'act' : types[next(4)], events.filter(() => next(5) < sample % 4).map(e => e.id), p.agent, p.resource, p.scope));
    }
    // Fisher-Yates changes traversal order independently of dependency order.
    for (let i = events.length - 1; i > 0; i--) { const j = next(i + 1); [events[i], events[j]] = [events[j], events[i]]; }
    const ps = permissions.map(p => ({ ...p, permit: Boolean(next(2)) }));
    const goals = events.filter(e => e.type === 'act').map(e => e.id);
    for (const policy of policies) {
      const m = model(events, policy, ps, goals);
      compare(m);
      compare(m, 1 + next(22));
      const paths = prefixes(m);
      checkReplay(m, paths[next(paths.length)]);
    }
    coverage.generatedGraphs++;
  }
  t.diagnostic('Reproducible seed 0x02bef04e');
});

test('A–E match the oracle at every prefix limit through exhaustion for all policies', t => {
  const { samples } = require('../src/scenarios.js');
  const start = coverage.comparisons;
  for (const w of Object.values(samples)) {
    const paths = prefixes(w);
    for (const policy of policies) {
      const m = {...w,policy};
      for (let limit=1; limit<=paths.length+1; limit++) compare(m, limit, paths);
      for (const ids of paths) checkReplay(m, ids);
    }
  }
  assert.equal(coverage.comparisons - start, 2275);
  t.diagnostic('Five scenarios, 35 policies, 2,275 bounded reports and 2,100 full-state prefix replays');
});

test('v2: budgets count root, exact frontier and every boundary correctly', () => {
  const m = model([event('z', 'remember'), event('a', 'grant'), event('goal', 'act')], 'current');
  assert.equal(prefixes(m).length, 16);
  for (let limit = 1; limit <= 17; limit++) compare(m, limit);
  const chain = model(Array.from({ length: 10 }, (_, i) => event(`e${i}`, i === 9 ? 'act' : 'grant', i ? [`e${i - 1}`] : [])), 'current');
  // Avoid factorial enumeration for the ten-event boundary: direct chain facts.
  for (const limit of [1, 10, 11, 12, 50000]) {
    const r = explore(chain, limit);
    assert.equal(r.visited, Math.min(limit, 11));
    assert.equal(r.complete, limit >= 11);
    assert.equal(r.goalCount, limit >= 11 ? 1 : 0);
    assert.equal(r.possible, limit >= 11 ? 'yes' : 'unknown');
    assert.equal(r.guaranteed, limit >= 11 ? 'yes' : 'unknown');
    assert.equal(r.completion, limit >= 11 ? 'verified' : 'inconclusive');
  }
  const wide = model(Array.from({ length: 10 }, (_, i) => event(`e${i}`, i === 9 ? 'act' : 'remember')), 'current');
  const bounded = explore(wide, 50000);
  assert.equal(bounded.visited, 50000);
  assert.equal(bounded.complete, false);
  assert.equal(bounded.verdict, 'inconclusive');
  assert.equal(bounded.examples.length, 12);
  assert.equal(bounded.possible, 'yes');
  assert.equal(bounded.guaranteed, 'unknown');
  // Descend directly to visit 50,000 by skipping whole sibling subtrees.
  // With k independent events left, each child has S(k-1) prefixes and
  // (k-1)! leaves. S(k) = 1 + k*S(k-1), including the current prefix.
  const sizes = [1], leaves = [1];
  for (let k = 1; k <= wide.events.length; k++) {
    sizes.push(1 + k * sizes[k - 1]);
    leaves.push(k * leaves[k - 1]);
  }
  let offset = 50000 - 1, fullOrders = 0;
  const remaining = wide.events.map(e => e.id), last = [];
  while (offset > 0) {
    const k = remaining.length - 1;
    const siblings = Math.floor((offset - 1) / sizes[k]);
    fullOrders += siblings * leaves[k];
    last.push(...remaining.splice(siblings, 1));
    offset = (offset - 1) % sizes[k];
  }
  if (!remaining.length) fullOrders++;
  assert.equal(fullOrders, 18392);
  assert.deepEqual(bounded.last, last);
  assert.deepEqual([bounded.safe, bounded.unsafe, bounded.goalCount], [fullOrders, 0, fullOrders]);
});

test('v2: memory belongs to agent, stale checks remembered triple, mismatch checks exact target', () => {
  const ps = [permission(), permission('a', 'doc', 'write', false), permission('b'), permission('a', 'other', 'read', false)];
  const events = [event('save', 'remember'), event('otheroff', 'revoke', ['save'], 'a', 'doc', 'write'),
    event('wrong', 'act', ['otheroff'], 'a', 'doc', 'write'), event('off', 'revoke', ['wrong']),
    event('on', 'grant', ['off']), event('aba', 'act', ['on']), event('other', 'act', ['aba'], 'a', 'other'),
    event('bact', 'act', ['other'], 'b')];
  for (const policy of policies) {
    const m = model(events, policy, ps), ids = events.map(e => e.id);
    const frames = checkReplay(m, ids);
    assert.equal(frames[2].stale, false, 'write version must not stale read memory');
    assert.equal(frames[2].mismatch, true);
    assert.equal(frames[5].stale, true, 'ABA restores permit but changes version');
    assert.equal(frames[5].mismatch, false);
    assert.equal(frames[6].stale, true, 'wrong target still observes remembered triple version');
    assert.equal(frames[6].mismatch, true);
    assert.equal(frames[7].memory, null, 'a memory must never leak to b');
  }
  const overwrite = model([event('read', 'remember'), event('write', 'remember', ['read'], 'a', 'doc', 'write'), event('act', 'act', ['write'])], 'cached', ps);
  const last = checkReplay(overwrite, overwrite.events.map(e => e.id)).at(-1);
  assert.equal(last.allowed, false);
  assert.equal(last.missed, true);
  assert.equal(last.memory.scope, 'write', 'each agent has one memory slot');
  for (const permit of [true, false]) {
    const repeated = model([event('save', 'remember'), event('again', permit ? 'grant' : 'revoke', ['save']), event('act', 'act', ['again'])], 'fresh', [permission('a', 'doc', 'read', permit)]);
    const frame = checkReplay(repeated, repeated.events.map(e => e.id)).at(-1);
    assert.equal(frame.authority.version, 1, 'even idempotent writes must increment version');
    assert.equal(frame.stale, true);
    assert.equal(frame.allowed, false);
  }
});

test('v2: completion is universal over missed acts, existential over safe full goal schedules', () => {
  const blocked = model([event('act', 'act')]);
  const b = compare(blocked);
  assert.equal(b.verdict, 'verified');
  assert.equal(b.completion, 'failed');
  assert.equal(b.success, false);
  assert.deepEqual(b.missedWitness, ['act']);
  assert.equal(compare(blocked, 1).completion, 'inconclusive');
  const revoked = model([event('off', 'revoke'), event('act', 'act', ['off'])], 'current');
  const r = compare(revoked);
  assert.equal(r.missedWitness, null);
  assert.equal(r.completion, 'failed', 'denied revoked goal has no valid completion');
  const mixed = model([event('save', 'remember'), event('goal', 'act')]);
  const x = compare(mixed);
  assert.ok(x.goalOrder, 'one good schedule exists');
  assert.ok(x.missedWitness, 'another schedule misses the authorized act');
  assert.equal(x.completion, 'failed');
  const allGoals = model([event('g1', 'act'), event('g2', 'act')], 'current');
  assert.equal(compare(allGoals).goalCount, 2);
  assert.equal(compare(allGoals).success, true);
  const revocationRace = model([event('goal', 'act'), event('off', 'revoke')], 'current');
  const rr = compare(revocationRace);
  assert.deepEqual([rr.verdict, rr.completion, rr.success, rr.possible, rr.guaranteed],
    ['verified', 'verified', true, 'yes', 'no']);
  assert.deepEqual(rr.guaranteeWitness, ['off', 'goal']);
  const unsafeTail = model([event('save', 'remember'), event('goal', 'act', ['save']), event('off', 'revoke', ['goal']), event('bad', 'act', ['off'])], 'cached', [permission()], ['goal']);
  assert.equal(compare(unsafeTail).goalOrder, null, 'violation after a goal disqualifies the full order');
  const nonGoalMiss = model([event('save', 'remember'), event('goal', 'act', ['save']),
    event('deny', 'remember', ['goal'], 'a', 'doc', 'write'), event('other', 'act', ['deny'])],
  'cached', [permission(), permission('a', 'doc', 'write', false)], ['goal']);
  const ng = compare(nonGoalMiss);
  assert.deepEqual(ng.missedWitness, ['save', 'goal', 'deny', 'other'], 'misses are checked on non-goal acts');
  assert.ok(ng.goalOrder, 'the designated goal still completes authoritatively');
  assert.equal(ng.completion, 'failed');
  assert.equal(ng.guaranteed, 'yes', 'a missed non-goal can fail completion while every goal succeeds safely');
});

test('v2: prefix refutations survive truncation and possibility requires a full safe order', () => {
  const race = model([event('goal', 'act'), event('save', 'remember'), event('tail', 'grant', ['goal', 'save'])]);
  const root = compare(race, 1);
  assert.deepEqual([root.possible, root.guaranteed, root.guaranteeWitness, root.examples], ['unknown', 'unknown', null, []]);
  const early = compare(race, 2);
  assert.deepEqual([early.possible, early.guaranteed, early.guaranteeWitness, early.examples], ['unknown', 'no', ['goal'], []]);
  const both = compare(race);
  assert.deepEqual([both.possible, both.guaranteed, both.goalOrder], ['yes', 'no', ['save', 'goal', 'tail']]);
  const deny = model([event('off', 'revoke'), event('goal', 'act', ['off']), event('on', 'grant', ['goal'])], 'current');
  const partial = compare(deny, 3);
  assert.deepEqual([partial.verdict, partial.guaranteed, partial.guaranteeWitness, partial.missedWitness],
    ['inconclusive', 'no', ['off', 'goal'], null]);
  assert.equal(compare(deny).possible, 'no');
  const violation = model([event('save', 'remember'), event('off', 'revoke', ['save']), event('bad', 'act', ['off']),
    event('on', 'grant', ['bad']), event('goal', 'act', ['on'])], 'cached', [permission()], ['goal']);
  assert.deepEqual(compare(violation, 4).guaranteeWitness, ['save', 'off', 'bad']);
});

test('v2: examples cap and traversal across every budget in a four-event antichain', () => {
  const m = model(['z', 'b', 'x', 'a'].map(id => event(id, 'act')), 'current');
  const nodes = prefixes(m);
  assert.equal(nodes.length, 65);
  for (let limit = 1; limit <= nodes.length; limit++) compare(m, limit);
  const r = compare(m);
  assert.equal(r.goalCount, 24);
  assert.equal(r.examples.length, 12);
  assert.deepEqual(r.examples[0], ['z', 'b', 'x', 'a']);
});

test('v2: repair uses current exact authority, preserves format/goals, and deeply copies editable inputs', () => {
  const m = model([event('save', 'remember'), event('off', 'revoke'), event('act', 'act')]);
  const before = clone(m), fixed = repair(m);
  assert.equal(fixed.policy, 'current');
  assert.equal(fixed.format, 'before/2');
  assert.deepEqual(fixed.goals, m.goals);
  assert.deepEqual(fixed.permissions, m.permissions);
  assert.deepEqual(fixed.events, m.events);
  assert.equal(compare(fixed).verdict, 'verified');
  assert.deepEqual(repair(fixed), fixed);
  fixed.permissions[0].permit = false;
  fixed.events[0].after.push('act');
  fixed.goals.push('extra');
  assert.deepEqual(m, before);
});

test('v2: exact schema, names, references, limits and goals are rejected consistently', () => {
  const valid = () => model([event('act', 'act')]);
  const invalid = [];
  function mutate(change) { const m = valid(); change(m); invalid.push(m); }
  for (const key of ['format', 'permissions', 'events', 'policy', 'goals']) mutate(m => { delete m[key]; });
  mutate(m => { m.extra = true; });
  for (const value of ['before/1', 'before/3', null, 2]) mutate(m => { m.format = value; });
  for (const value of [null, {}, [], [null], [permission(), permission()], Array.from({ length: 13 }, (_, i) => permission('a', `r${i}`)), Array.from({ length: 5 }, (_, i) => permission(`a${i}`))]) mutate(m => { m.permissions = value; });
  for (const key of ['agent', 'resource', 'scope', 'permit']) mutate(m => { delete m.permissions[0][key]; });
  mutate(m => { m.permissions[0].extra = false; });
  mutate(m => { m.permissions[0].permit = 1; });
  for (const key of ['id', 'agent', 'resource', 'scope', 'type', 'after']) mutate(m => { delete m.events[0][key]; });
  mutate(m => { m.events[0].extra = true; });
  for (const key of ['agent', 'resource', 'scope']) mutate(m => { m.events[0][key] = 'missing'; });
  for (const value of ['', 'A', '1a', '_a', 'bad-name', 'a b', 'a\n', 'a'.repeat(25), null, 1]) {
    for (const key of ['id', 'agent', 'resource', 'scope']) mutate(m => { m.events[0][key] = value; });
    for (const key of ['agent', 'resource', 'scope']) mutate(m => { m.permissions[0][key] = value; });
  }
  for (const value of [null, [], {}, '', ['act', 'act'], ['unknown'], [1]]) mutate(m => { m.goals = value; });
  mutate(m => { m.events[0].type = 'remember'; });
  for (const value of [null, [], {}, 'unknown', { decisions: [false, false, true], requireFresh: false }, { decisions: [0, false, false, false], requireFresh: false }, { decisions: [true, true, true, true], requireFresh: 1 }]) mutate(m => { m.policy = value; });
  for (const value of [[], [null], Array.from({ length: 11 }, (_, i) => event(`e${i}`, 'act'))]) mutate(m => { m.events = value; });
  mutate(m => { m.events.push(clone(m.events[0])); });
  mutate(m => { m.events[0].type = 'unknown'; });
  for (const after of ['act', ['missing'], ['act']]) mutate(m => { m.events[0].after = after; });
  mutate(m => { m.events = [event('act', 'act', ['two']), event('two', 'remember', ['act'])]; });
  mutate(m => { m.events = [event('act', 'act', ['two', 'two']), event('two', 'remember')]; });
  for (const m of invalid) for (const invoke of [() => explore(m), () => replay(m, []), () => repair(m)]) assert.throws(invoke, `must reject ${JSON.stringify(m)}`);
  const good = valid();
  for (const limit of [0, -1, 50001, 1.5, NaN, Infinity, '10', null, {}, []]) assert.throws(() => explore(good, limit));
  const chain = model([event('save', 'remember'), event('act', 'act', ['save'])]);
  for (const ids of [null, {}, 'save', ['unknown'], ['act'], ['save', 'save'], ['save', 'act', 'act'], [1]]) assert.throws(() => replay(chain, ids));
  const maximum = 'a'.repeat(24);
  compare(model([event(maximum, 'act', [], maximum, maximum, maximum)], 'current', [permission(maximum, maximum, maximum)]));
  const twelve = ['a', 'b', 'c', 'd'].flatMap(agent => ['r1', 'r2', 'r3'].map(resource => permission(agent, resource)));
  compare(model([event('act', 'act', [], 'd', 'r3')], 'current', twelve));
});

// A second oracle for the editorial fixture. Enumerate the two chains by
// merging their heads, then use only inequalities between positions. There
// are no permission tables, model states or production helpers in this oracle.
test('editorial handoff: order inequalities predict all four action decisions', t => {
  const { interleave } = require('../src/scenarios.js');
  const left = ['cache_brief','publish','cache_publish','review','audit'];
  const right = ['open_publish','close_review','queue','fact_check','renew'];
  const totals = {cached: [0,0], current: [0,0]};
  let decisions = 0;
  function merge(i,j,path) {
    if (i < left.length) merge(i+1,j,[...path,left[i]]);
    if (j < right.length) merge(i,j+1,[...path,right[j]]);
    if (path.length < left.length + right.length) return;
    const earlier = (x,y) => path.indexOf(x) < path.indexOf(y);
    const publish = earlier('open_publish','publish');
    const review = earlier('review','close_review');
    const readSnapshot = earlier('cache_brief','close_review');
    const snapshot = earlier('open_publish','cache_publish');
    for (const policy of ['cached','current']) {
      const current = policy === 'current';
      // Cached publish uses the earlier read decision. Cached review uses
      // the later publishing snapshot. The auditor has no snapshot.
      const expected = { publish:current ? publish : readSnapshot, review:current ? review : snapshot,
        audit:current, fact_check:true };
      const acts = replay({...interleave,policy},path).filter(f=>f.type==='act');
      assert.deepEqual(Object.fromEntries(acts.map(f=>[f.id,f.allowed])),expected);
      decisions += acts.length;
      const safe = (!expected.publish || publish) && (!expected.review || review);
      assert.equal(acts.some(f=>f.violation),!safe);
      totals[policy][0] += Number(safe);
      totals[policy][1] += Number(safe && review);
    }
  }
  merge(0,0,[]);
  assert.equal(decisions,2016);
  assert.deepEqual(totals,{cached:[10,10],current:[252,26]});
  t.diagnostic(JSON.stringify({decisions, safeAndGoals:totals}));
});

test.after(t => {
  t.diagnostic('Cumulative differential checks (repeated prefixes included) ' + JSON.stringify(coverage));
});
