'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { explore, replay, repair } = require('../src/engine.js');
const { samples } = require('../src/scenarios.js');
const { encode, decode } = require('../src/exchange.js');
const full = w => w.events.map(e => e.id);
const bundle = workflow => ({ workflow, budget: 10000, trace: full(workflow) });

test('A–D exact explored results and preservation of every originally legitimate act on each order', () => {
  const expected = { revoked: [5,1,0], race: [8,2,1], moved: [7,1,1], restore: [6,1,1] };
  for (const key of Object.keys(expected)) {
    const w = samples[key];
    const [nodes, orders, goals] = expected[key];
    const r = explore(w), fixed = repair(w), after = explore(fixed);
    assert.deepEqual([r.visited, r.safe + r.unsafe, r.unsafe], [nodes, orders, 1]);
    assert.deepEqual([after.visited, after.safe, after.unsafe, after.goalCount, after.success],
      [nodes, orders, 0, goals, goals === 1]);
    for (const ids of [r.safeOrder, r.unsafeOrder].filter(Boolean)) {
      const corrected = replay(fixed, ids);
      replay(w, ids).forEach((f, i) => {
        assert.deepEqual(corrected[i].state, f.state);
        if (f.authority.permit && f.allowed) assert.equal(corrected[i].allowed, true);
        if (f.violation) assert.equal(corrected[i].allowed, false);
      });
    }
  }
});

test('E newsroom independently interleaves two chains and preserves all timely releases', () => {
  const w = samples.newsroom, fixed = repair(w);
  const r = explore(w), a = explore(fixed);
  const orders = [];
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 5; j++) {
    const order = ['brief','seal','hold'];
    order.splice(i, 0, 'queue');
    order.splice(j, 0, 'release');
    orders.push(order.join(','));
    const before = replay(w, order), after = replay(fixed, order);
    const hold = order.indexOf('hold');
    assert.equal(before[j].allowed, i < hold);
    assert.equal(before[j].violation, i < hold && j > hold);
    assert.equal(after[j].allowed, j < hold);
    assert.ok(after[order.indexOf('seal')].allowed);
    assert.deepEqual(after.map(f => f.state), before.map(f => f.state));
  }
  for (const result of [r,a]) {
    assert.deepEqual(result.examples.map(p => p.join(',')).sort(), orders.sort());
    assert.deepEqual([result.goalCount,result.possible,result.guaranteed], [6,'yes','no']);
  }
  assert.deepEqual([r.unsafe,a.unsafe,a.success],[3,0,true]);
});

test('A–E original and corrected default reports remain identical to the regression fixture', () => {
  const evidence = require('./fixtures/results.json');
  assert.deepEqual(Object.keys(samples).sort(), Object.keys(evidence).sort());
  for (const [key,w] of Object.entries(samples)) {
    assert.deepEqual({original:explore(w),corrected:explore(repair(w))}, evidence[key], key);
  }
});

test('C regrant to archive.read never confers archive.export; old snapshot measured at draft.export', () => {
  const w = samples.moved;
  const [send, read] = replay(w, full(w)).slice(-2);
  assert.deepEqual([send.stale, send.mismatch, send.violation], [true, true, true]);
  assert.deepEqual([read.stale, read.mismatch, read.violation], [true, true, false]);
  assert.equal(read.memory.version, read.authority.version); // equal counters on distinct permissions
  assert.deepEqual(send.state.permissions.map(p => [p.resource, p.scope, p.permit, p.version]),
    [['draft','export',false,2], ['archive','read',true,1], ['archive','export',false,0]]);
});

test('D after renewal the old fresh-only rule is safe but unnecessarily refuses the authorized goal', () => {
  const w = samples.restore;
  const fresh = explore({ ...w, policy: 'fresh' });
  assert.deepEqual([fresh.verdict, fresh.completion, fresh.success], ['verified','failed',false]);
  assert.deepEqual(fresh.missedWitness, full(w));
  const original = replay(w, full(w)), fixed = replay(repair(w), full(w));
  assert.deepEqual([original[2].allowed, fixed[2].allowed, original[4].allowed, fixed[4].allowed],
    [true,false,true,true]);
});

test('strict JSON round-trip preserves exact schedules, reports, custom decisions and independent replay prefixes', () => {
  for (const w of Object.values(samples)) for (const policy of [w.policy, 'fresh', 'current',
    { decisions: [false,true,false,true], requireFresh: false }]) {
    const workflow = { ...w, policy };
    for (const trace of [[], full(w).slice(0,2), full(w)]) {
      const text = encode(workflow, 1, trace);
      const b = decode(text);
      assert.deepEqual(b, { workflow, budget: 1, trace });
      assert.equal(encode(b.workflow, b.budget, b.trace), text);
      assert.deepEqual(replay(workflow, trace), replay(b.workflow, b.trace));
      assert.equal(explore(b.workflow,b.budget).verdict, 'inconclusive');
      assert.deepEqual(explore(workflow), explore(b.workflow));
    }
  }
});

test('reject ambiguous, forged, oversized, cyclic, unknown, non-decimal and malformed input before adoption', () => {
  const b = bundle(samples.revoked), raw = JSON.stringify(b);
  const invalid = [
    raw.replace('"budget":', '"budget":3,"bud\\u0067et":'),
    raw.replace('"agent":', '"agent":"x","agent":'),
    raw.replace('"permit":', '"per\\u006dit":true,"permit":'),
    raw.replace('10000','1.00000000000000001'), raw.replace('10000','1e3'),
    raw.replace('"events":','"__proto__":{},"events":'),
    raw.replace('10000','50001'), raw.slice(1), raw + ' '.repeat(32768), 'null', '{}',
    '['.repeat(1000) + ']'.repeat(1000), raw.replace('before/2','before/1'),
    raw.replace('"courier"', '"<script>"'), JSON.stringify({ ...b, verdict: 'verified' }),
    JSON.stringify({ ...b, trace: ['export'] }), JSON.stringify({ ...b, trace: ['grant','grant'] }),
    JSON.stringify({ ...b, budget: '1' }), JSON.stringify({ ...b, trace: null }),
    JSON.stringify({ ...b, workflow: { ...b.workflow, goals: [] } }),
    raw.replace('"after":[]', '"after":["export"]')
  ];
  for (const text of invalid) assert.throws(() => decode(text), TypeError);
  assert.throws(() => encode(b.workflow,0,[]));
  assert.throws(() => encode(b.workflow,1,['export']));
  assert.throws(() => encode(b.workflow,1,undefined));
  assert.deepEqual(decode(raw), b);
});

test('JSON models reject invalid permission, event, policy and goal boundaries at every entry point', () => {
  const edits = [
    w => { w.permissions = []; },
    w => { w.permissions.push({ ...w.permissions[0] }); },
    w => { w.permissions[0].permit = 1; },
    w => { w.permissions[0].resource = 'a'.repeat(25); },
    w => { w.permissions[0].extra = false; },
    w => { w.permissions = Array.from({ length: 5 }, (_, i) => ({ ...w.permissions[0], agent: `a${i}` })); },
    w => { w.events[0].scope = 'unknown'; },
    w => { w.events[0].after = [w.events[0].id]; },
    w => { w.events[1].after = [w.events[0].id, w.events[0].id]; },
    w => { w.events[0].extra = null; },
    w => { w.goals = [w.events[0].id]; },
    w => { w.goals.push(w.goals[0]); },
    w => { w.goals = ['missing']; },
    w => { w.policy = { decisions: [true, false, true], requireFresh: false }; },
    w => { w.policy = { decisions: [true, false, true, 1], requireFresh: false }; },
    w => { w.policy = { decisions: [true, false, true, false], requireFresh: 'false' }; },
    w => { w.policy = { decisions: [true, false, true, false], requireFresh: false, verdict: 'verified' }; }
  ];
  for (const edit of edits) {
    const w = structuredClone(samples.revoked);
    edit(w);
    for (const invoke of [() => explore(w), () => replay(w, []), () => repair(w),
      () => encode(w, 1, []), () => decode(JSON.stringify({ workflow: w, budget: 1, trace: [] }))]) {
      assert.throws(invoke, TypeError, JSON.stringify(w));
    }
  }
});

test('interchange enforces exact 32 KiB UTF-8 boundary and strict decimal budget spellings', () => {
  const b = bundle(samples.revoked), raw = JSON.stringify(b);
  assert.deepEqual(decode(raw + ' '.repeat(32768 - Buffer.byteLength(raw))), b);
  assert.throws(() => decode(raw + ' '.repeat(32769 - Buffer.byteLength(raw))), TypeError);
  // This text fits the character limit but exceeds the byte limit; size fails before field validation.
  const multibyte = raw.replace('"workflow":', '"é":0,"workflow":');
  assert.throws(() => decode(multibyte + ' '.repeat(32768 - multibyte.length)),
    { name: 'TypeError', message: /32 KiB/ });
  for (const number of ['0', '-0', '-1', '1.0', '1e0', '1E+0', '01', '50001', '999999999999999999999']) {
    assert.throws(() => decode(raw.replace('"budget":10000', `"budget":${number}`)), TypeError, number);
  }
  for (const budget of [1, 50000]) assert.equal(decode(encode(b.workflow, budget, [])).budget, budget);
  assert.deepEqual(decode(raw.replace('"budget":', '"bud\\u0067et":')), b);
});

test('scoped exploration at the exact final prefix distinguishes exhausted and truncated searches', () => {
  const w = repair(samples.restore), complete = explore(w);
  assert.equal(complete.visited, w.events.length + 1);
  const short = explore(w, complete.visited - 1), exact = explore(w, complete.visited);
  assert.deepEqual([short.complete, short.verdict, short.completion, short.possible],
    [false, 'inconclusive', 'inconclusive', 'unknown']);
  assert.deepEqual([exact.complete, exact.verdict, exact.completion, exact.possible],
    [true, 'verified', 'verified', 'yes']);
  assert.deepEqual(exact, complete, 'an exhausted search must not report a truncation frontier');
  assert.deepEqual(explore(w, 50000), complete);
});

test('repeated exploration, replay and repair preserve JSON inputs and earlier snapshots', () => {
  for (const sample of Object.values(samples)) {
    const w = structuredClone(sample), original = structuredClone(w), ids = full(w);
    const frames = replay(w, ids), savedFrames = structuredClone(frames), result = explore(w);
    assert.deepEqual(explore(w), result);
    assert.deepEqual(replay(w, ids), frames);
    const fixed = repair(w);
    assert.deepEqual(repair(fixed), fixed);
    fixed.events[0].after.push('local_edit');
    fixed.permissions[0].permit = !fixed.permissions[0].permit;
    fixed.goals.push('local_goal');
    assert.deepEqual(w, original);
    assert.deepEqual(frames, savedFrames);
    for (let n = 0; n <= ids.length; n++) assert.deepEqual(replay(w, ids.slice(0, n)), frames.slice(0, n));
  }
});
