// Pure, deterministic transitions. No browser or operating-system capabilities.
(function (root) {
  'use strict';
  const validName = value => typeof value === 'string' && /^[a-z][a-z0-9_]{0,23}$/.test(value);
  const record = x => x !== null && typeof x === 'object' &&
    (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
  const fields = (value, names) => record(value) && Object.keys(value).length === names.length &&
    names.every(k => Object.hasOwn(value, k));
  const bool = x => typeof x === 'boolean';
  function requireThat(condition, message) {
    if (!condition) throw new TypeError(message);
  }

  const scoped = model => record(model) && Object.hasOwn(model, 'format');
  const sameTarget = (a, b) => a.resource === b.resource && a.scope === b.scope;
  const samePermission = (a, b) => a.agent === b.agent && sameTarget(a, b);

  function validatePermissions(permissions) {
    requireThat(Array.isArray(permissions) && permissions.length >= 1 && permissions.length <= 12,
      'Use 1–12 permissions.');
    const agents = new Set();
    for (const [index, p] of permissions.entries()) {
      requireThat(fields(p, ['agent', 'resource', 'scope', 'permit']) && validName(p.agent) &&
        validName(p.resource) && validName(p.scope) && bool(p.permit), 'Invalid permission.');
      requireThat(permissions.findIndex(q => samePermission(q, p)) === index, 'Duplicate permission.');
      agents.add(p.agent);
    }
    requireThat(agents.size <= 4, 'Use at most 4 agents.');
  }

  function validate(model) {
    const v2 = scoped(model);
    if (v2) {
      requireThat(fields(model, ['format', 'permissions', 'events', 'policy', 'goals']) &&
        model.format === 'before/2', 'Expected a before/2 model.');
      validatePermissions(model.permissions);
    } else {
      requireThat(fields(model, ['initial', 'events', 'policy']), 'Expected initial, events and policy.');
      requireThat(record(model.initial), 'Expected an agent map.');
      const names = Object.keys(model.initial);
      requireThat(names.length >= 1 && names.length <= 4 && names.every(a =>
        validName(a) && bool(model.initial[a])), 'Use 1–4 agents with boolean permissions.');
    }
    const { initial, permissions, events, policy, goals } = model;
    requireThat(['cached', 'current', 'fresh'].includes(policy) ||
      (fields(policy, ['decisions', 'requireFresh']) && bool(policy.requireFresh) &&
        Array.isArray(policy.decisions) && policy.decisions.length === 4 &&
        [...policy.decisions].every(bool)), 'Unknown decision policy.');
    requireThat(Array.isArray(events) && events.length >= 1 && events.length <= 10,
      'Use 1–10 events.');
    const ids = new Set();
    const eventFields = v2 ? ['id', 'agent', 'resource', 'scope', 'type', 'after'] :
      ['id', 'agent', 'type', 'after'];
    for (const e of events) {
      requireThat(fields(e, eventFields) && validName(e.id) &&
        !ids.has(e.id), 'Invalid or duplicate event ID.');
      ids.add(e.id);
      if (v2) requireThat(permissions.some(p => samePermission(p, e)), 'Unknown permission.');
      else requireThat(validName(e.agent) && Object.hasOwn(initial, e.agent), 'Unknown agent.');
      requireThat(['grant', 'revoke', 'remember', 'act'].includes(e.type), 'Unknown event.');
      requireThat(Array.isArray(e.after) && e.after.length < events.length &&
        new Set(e.after).size === e.after.length, 'Invalid or duplicate dependencies.');
    }
    const done = new Set();
    for (const e of events) {
      for (const id of e.after) requireThat(ids.has(id), 'Unknown prerequisite.');
    }
    // Each pass must schedule another event. A stuck nonempty graph has a cycle.
    while (done.size < events.length) {
      const next = events.find(e => !done.has(e.id) && e.after.every(id => done.has(id)));
      requireThat(next, 'Cyclic dependencies.');
      done.add(next.id);
    }
    if (v2) {
      requireThat(Array.isArray(goals) && goals.length >= 1 && goals.length <= events.length &&
        new Set(goals).size === goals.length && [...goals].every(id =>
          events.some(e => e.id === id && e.type === 'act')), 'Use distinct action IDs as goals.');
    }
  }

  function start(model) {
    if (scoped(model)) return {
      permissions: model.permissions.map(p => ({ ...p, version: 0 })),
      memories: Object.fromEntries(model.permissions.map(p => [p.agent, null]))
    };
    return Object.fromEntries(Object.entries(model.initial).map(([agent, permit]) =>
      [agent, { authority: { permit, version: 0 }, memory: null }]));
  }

  function decide(policy, authority, memory, mismatch = false) {
    const recalled = memory?.permit === true;
    const matches = !mismatch && memory?.version === authority.version;
    if (policy === 'cached') return recalled;
    if (policy === 'current') return authority.permit;
    if (policy === 'fresh') return recalled && matches && authority.permit;
    // Rows are remembered deny/allow, columns authoritative deny/allow.
    const index = Number(recalled) * 2 + Number(authority.permit);
    return policy.decisions[index] && (!policy.requireFresh || matches);
  }

  function scopedStep(state, event, policy) {
    const { id, agent, resource, scope, type } = event;
    const target = state.permissions.find(p => samePermission(p, event));
    let authority = { permit: target.permit, version: target.version };
    let memory = state.memories[agent];
    if (type === 'grant' || type === 'revoke') {
      authority = { permit: type === 'grant', version: target.version + 1 };
      state = { ...state, permissions: state.permissions.map(p =>
        p === target ? { ...p, ...authority } : p) };
    }
    if (type === 'remember') {
      memory = { resource, scope, ...authority };
      state = { ...state, memories: { ...state.memories, [agent]: memory } };
    }
    const act = type === 'act';
    const mismatch = act && memory !== null && !sameTarget(memory, event);
    // A snapshot ages only when its own permission changes, even on a different target's act.
    const source = mismatch ? state.permissions.find(p => p.agent === agent && sameTarget(p, memory)) : target;
    const stale = act && memory !== null && memory.version !== source.version;
    const allowed = act ? decide(policy, authority, memory, mismatch) : null;
    const violation = allowed === true && !authority.permit;
    const missed = allowed === false && authority.permit;
    return { id, agent, resource, scope, type, authority, memory, allowed, stale, mismatch,
      violation, missed, state };
  }

  function step(state, event, policy) {
    if (Object.hasOwn(event, 'resource')) return scopedStep(state, event, policy);
    const { id, agent, type } = event;
    let { authority, memory } = state[agent];
    if (type === 'grant' || type === 'revoke') {
      authority = { permit: type === 'grant', version: authority.version + 1 };
    }
    if (type === 'remember') memory = authority; // snapshots are replaced, never mutated
    const act = type === 'act';
    const allowed = act ? decide(policy, authority, memory) : null;
    const stale = act && memory !== null && memory.version !== authority.version;
    const violation = allowed === true && !authority.permit;
    return { id, agent, type, authority, memory, allowed, stale, violation,
      state: { ...state, [agent]: { authority, memory } } };
  }

  function replay(model, ids) {
    validate(model);
    requireThat(Array.isArray(ids) && ids.length <= model.events.length, 'Invalid trace.');
    const frames = [], done = new Set();
    let state = start(model);
    for (const id of ids) {
      const e = model.events.find(event => event.id === id);
      requireThat(e && !done.has(id) && e.after.every(dep => done.has(dep)), 'Event is not enabled.');
      const frame = step(state, e, model.policy);
      frames.push(frame);
      state = frame.state;
      done.add(id);
    }
    return frames;
  }

  function explore(model, limit = 10000) {
    validate(model);
    requireThat(Number.isInteger(limit) && limit > 0 && limit <= 50000, 'Choose 1–50,000 prefixes.');
    const path = [];
    const result = { visited: 0, safe: 0, unsafe: 0, complete: true, witness: null,
      safeOrder: null, unsafeOrder: null, last: [], staleAttempts: 0 };
    const goals = scoped(model) ? new Set(model.goals) : null;
    if (goals) Object.assign(result, { missedWitness: null, goalOrder: null, goalCount: 0,
      guaranteeWitness: null, examples: [] });
    function walk(state, violated, goalsMet) {
      result.visited++;
      if (path.length === model.events.length) {
        if (goals && result.examples.length < 12) result.examples.push(path.slice());
        if (violated) {
          result.unsafe++;
          result.unsafeOrder ??= path.slice();
        } else {
          result.safe++;
          result.safeOrder ??= path.slice();
          if (goals && goalsMet) {
            result.goalCount++;
            result.goalOrder ??= path.slice();
          }
        }
        return;
      }
      for (const e of model.events) {
        if (path.includes(e.id) || !e.after.every(id => path.includes(id))) continue;
        // A limit is a truncation only if another enabled prefix actually exists.
        if (result.visited === limit) {
          result.complete = false;
          return;
        }
        path.push(e.id);
        const frame = step(state, e, model.policy);
        if (frame.stale) result.staleAttempts++;
        if (frame.violation) result.witness ??= path.slice();
        if (frame.missed) result.missedWitness ??= path.slice();
        if (result.visited + 1 === limit) result.last = path.slice();
        const goalSatisfied = !goals?.has(e.id) || (frame.allowed && frame.authority.permit);
        // Every prefix extends to a full order. Later events cannot undo either failure.
        if (goals && (frame.violation || !goalSatisfied)) result.guaranteeWitness ??= path.slice();
        walk(frame.state, violated || frame.violation, goalsMet && goalSatisfied);
        path.pop();
        if (!result.complete) return;
      }
    }
    walk(start(model), false, true);
    // Reaching the numeric limit at the final leaf need not truncate the search.
    // Only an unvisited successor makes the saved prefix a budget frontier.
    if (result.complete) result.last = [];
    result.verdict = result.witness ? 'counterexample' : result.complete ? 'verified' : 'inconclusive';
    if (goals) {
      // Any missed authorized act refutes completion. Absence of a goal order requires exhaustion.
      const failed = result.missedWitness || (result.complete && !result.goalOrder);
      result.completion = failed ? 'failed' : result.complete ? 'verified' : 'inconclusive';
      result.success = result.verdict === 'verified' && result.completion === 'verified';
      result.possible = result.goalOrder ? 'yes' : result.complete ? 'no' : 'unknown';
      result.guaranteed = result.guaranteeWitness ? 'no' : result.complete ? 'yes' : 'unknown';
    }
    return result;
  }

  function repair(model) {
    validate(model);
    const events = model.events.map(e => ({ ...e, after: [...e.after] }));
    if (scoped(model)) return { format: model.format, permissions: model.permissions.map(p => ({ ...p })),
      events, policy: 'current', goals: [...model.goals] };
    return { initial: { ...model.initial }, policy: 'fresh', events };
  }
  const api = Object.freeze({ validate, explore, replay, repair });
  if (typeof module === 'object') module.exports = api;
  else root.Before = api;
})(globalThis);
