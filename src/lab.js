'use strict';
const $ = id => document.getElementById(id);
const { explore, repair, replay } = Before;
const examples = {
  revoked: ['A', 'Revoked permission', 'Can Courier export the report after access is withdrawn?'],
  race: ['B', 'The order race', 'Which order lets Scout prepare and Courier export the report?'],
  moved: ['C', 'A different resource', 'Does read access to the archive permit exporting it?'],
  restore: ['D', 'Permission renewed', 'Stop the early export while preserving the authorized delivery.'],
  interleave: ['F', 'Editorial handoff', 'Publishing opens as read access closes. Can both review and fact-check finish safely?'],
  newsroom: ['E', 'Newsroom hold', 'Can the publisher release a bulletin before the archive team places it on hold?']
};
const display = { cached: 'Memory only', fresh: 'Fresh grant', current: 'Exact authority' };
const pad = n => String(n).padStart(2, '0');
const icon = (id, name) => $(id).querySelector('use').setAttribute('href', '#' + name);
const version = value => value ? (value.permit ? 'Allow' : 'Deny') + ' · v' + value.version : 'Empty';
const target = x => x.resource + '.' + x.scope;
const decision = f => f.allowed ? 'allow' : 'block';
let original, model, report, originalReport, budget, fixed;
let frames, index, timer, paused, choices, pinned, activeSample;

// Both inspectors project the same exact permission. A snapshot's age is
// measured against its own source, even if this event uses another scope.
function permissionView(frame) {
  const focus = frame || frames[0] || model.permissions[0];
  const find = (list, key) => list.find(p => p.agent === focus.agent && target(p) === target(key));
  const authority = frame?.authority ?? { permit: find(model.permissions, focus).permit, version: 0 };
  const memory = frame?.memory ?? null;
  const source = memory && find(frame.state.permissions, memory);
  return { focus, authority, memory, source,
    stale: !!memory && memory.version !== source.version,
    mismatch: !!memory && target(memory) !== target(focus) };
}

function blockedGoal(frame) {
  return model.goals.includes(frame.id) && !frame.allowed;
}

// Generic replays prioritize safety, then blocked goals, then other misses.
// Named witnesses can instead focus their own endpoint.
function primaryFault() {
  return frames.find(f => f.violation) || frames.find(blockedGoal) || frames.find(f => f.missed);
}

function adopt(workflow, limit, trace, key) {
  // Validate before replacing a working example, even when called by the editor.
  Before.validate(workflow);
  activeSample = key || 'custom';
  const sample = examples[key];
  $('scenarioNumber').textContent = sample ? 'Scenario ' + sample[0] : 'Local workflow';
  $('title').textContent = sample?.[1] ?? 'Custom workflow';
  $('subtitle').textContent = sample?.[2] ?? 'Edit the model or select a trace to inspect individual decisions.';
  for (const id of Object.keys(examples)) $(id).setAttribute('aria-pressed', String(id === key));
  frames = [];
  index = -1;
  pinned = Array.isArray(trace);
  original = workflow;
  budget = limit;
  fixed = false;
  run(trace);
}

function scenarioView(key) { adopt(Scenarios[key], 10000, null, key); }

function run(selected) {
  stop();
  model = fixed ? repair(original) : original;
  report = explore(model, budget);
  if (!fixed) originalReport = report;
  const { verdict, witness, complete, visited, safe, unsafe, goalCount, completion, missedWitness } = report;
  const failed = !!witness, verified = verdict === 'verified';
  const total = safe + unsafe;
  $('counts').textContent = model.permissions.length + ' permission' + (model.permissions.length === 1 ? '' : 's') +
    ' · ' + model.events.length + ' event' + (model.events.length === 1 ? '' : 's');
  $('verdict').dataset.kind = verdict;
  icon('verdict', verified ? 'check' : 'alert');
  $('verdict').querySelector('strong').textContent = failed ? 'Violation found' :
    verified ? 'Safety verified' : 'Inconclusive';
  if (failed) {
    const e = model.events.find(item => item.id === witness.at(-1));
    $('reason').textContent = e.id + ' allowed ' + e.agent + ' to use ' + target(e) +
      ' under denial. Select the counterexample to replay the exact order.';
  } else {
    $('reason').textContent = verified ? 'No unauthorized action was allowed in any valid order of this model.' :
      'No violation in the visited prefixes. The budget left part of the model unchecked.';
  }
  $('labGoal').textContent = report.possible + ' / ' + report.guaranteed;
  $('completion').textContent = completion;
  $('goalsMet').textContent = goalCount + ' of ' + total + (complete ? '' : ' finished');
  $('rule').textContent = display[model.policy] || 'Custom table';
  $('coverage').textContent = visited + ' · ' + (complete ? 'complete' : 'partial');
  $('ratio').textContent = unsafe + ' of ' + total + (complete ? '' : ' finished');
  if (missedWitness) {
    $('whyGoal').textContent = 'Blocked authorized action “' + missedWitness.at(-1) + '”. Utility fails even for a non-goal action.';
  } else if (!complete) {
    $('whyGoal').textContent = 'Verifying utility requires all orders to be checked. Goal counts cover finished orders only.';
  } else {
    $('whyGoal').textContent = goalCount ?
      'At least one safe order meets every goal. No authorized action was blocked in any order.' :
      'No safe order meets every goal. Blocking every action cannot pass completion.';
  }
  updateSuggestion();
  const sameOrder = selected && selected.join(',') === frames.map(f => f.id).join(',');
  traceChoices(selected, sameOrder ? index : undefined);
}

function updateSuggestion() {
  let title, message, action;
  if (fixed) {
    const before = originalReport;
    title = report.success ? 'Safety and utility verified' : report.complete ? 'Repair falls short' : 'Repair inconclusive';
    message = 'Violating orders ' + before.unsafe + ' → ' + report.unsafe + '. Safe goal orders ' +
      before.goalCount + ' → ' + report.goalCount + '. Same graph and budget.' +
      (report.complete ? '' : ' Counts are partial.');
    action = 'Restore original';
  } else if (report.witness || report.missedWitness) {
    title = 'Proposed correction';
    message = 'Check the current permission for this agent, resource and scope at each action. Recheck safety and utility.';
    action = 'Apply repair & verify';
  } else if (!report.complete) {
    title = 'Search limit reached';
    message = budget === 50000 ? 'Maximum budget reached. Test a smaller model separately. The original remains inconclusive.' :
      'Increase the prefix budget to check more orders.';
    action = budget === 50000 ? 'Review workflow' : 'Adjust budget';
  } else if (!report.success) {
    title = 'Goal unreachable';
    message = 'No order permits all goals together. Review the workflow, required actions and dependencies.';
    action = 'Review workflow';
  } else {
    title = 'Both checks passed';
    message = report.guaranteed === 'yes' ? 'Every order is safe and meets every goal.' :
      'At least one safe order meets every goal. Some orders block a goal.';
    action = 'Edit decision rule';
  }
  $('fixTitle').textContent = title;
  $('advice').textContent = message;
  $('apply').querySelector('span').textContent = action;
  icon('apply', fixed ? 'reset' : 'arrow');
}

function traceChoices(selected, retained) {
  choices = [];
  function add(name, ids, focusEnd = false) {
    if (!ids) return;
    const key = ids.join(',');
    const existing = choices.find(c => c.key === key);
    // A full order may also be the endpoint of several different proofs.
    // Keep named witness selections even when their event IDs coincide.
    if (existing && !focusEnd) return;
    choices.push({ name, key, ids, focusEnd });
  }
  add('Counterexample', report.witness, true);
  add('Authorized but blocked', report.missedWitness, true);
  add('Safe goal order', report.goalOrder);
  add('Full violating order', report.unsafeOrder);
  add('Full safe order', report.safeOrder);
  add('Guarantee refuted', report.guaranteeWitness, true);
  if (fixed) {
    add('Original counterexample', originalReport.witness, true);
    add('Originally blocked', originalReport.missedWitness, true);
    add('Original violating order', originalReport.unsafeOrder);
  }
  if (!report.complete) add('Budget frontier', report.last, true);
  if (selected && !choices.some(c => c.key === selected.join(','))) add('Selected replay', selected);
  $('paths').replaceChildren(...choices.map((c, i) => new Option(c.name, String(i))));
  const pick = selected ? choices.findIndex(c => c.key === selected.join(',')) : 0;
  $('paths').value = String(pick);
  selectOrder(retained);
  document.dispatchEvent(new Event('workflowchange'));
}

function selectOrder(retained) {
  stop();
  paused = false;
  const choice = choices[Number($('paths').value)];
  frames = replay(model, choice.ids);
  $('manual').value = choice.ids.join(', ');
  $('manualError').textContent = '';
  $('traceIds').textContent = choice.name + ' · ' + (choice.ids.join(' → ') || 'Initial state');
  $('goalList').textContent = 'Goal actions · ' + model.goals.join(', ') + '. Replay does not expand search coverage.';
  const policy = model.policy;
  $('logic').textContent = 'Safety rule · allow implies current permission for the exact target. ' +
    (typeof policy === 'string' ? 'Decision rule · ' + display[policy] :
      'Custom decisions (00, 01, 10, 11) · ' + policy.decisions.map(Number).join(' ') + (policy.requireFresh ? ' + matching snapshot' : ''));
  const previous = fixed ? replay(original, choice.ids) : null;
  const rows = [];
  const firstViolation = frames.find(f => f.violation);
  const firstMiss = frames.find(f => f.missed);
  const separate = [];
  if (firstViolation && !report.witness) separate.push('Replay proves a violation at ' + firstViolation.id + ' beyond the search budget.');
  if (firstMiss && !report.missedWitness) separate.push('Replay proves an authorized denial at ' + firstMiss.id + ' beyond the search budget.');
  if (!report.complete && report.possible === 'unknown' && frames.length === model.events.length &&
    !firstViolation && !frames.some(blockedGoal)) {
    separate.push('This replay separately proves safe completion is possible.');
  }
  if (report.guaranteed === 'unknown' && (firstViolation || frames.some(blockedGoal))) {
    separate.push('This replay separately refutes guaranteed completion.');
  }
  $('independent').textContent = separate.join(' ');
  $('independent').hidden = !separate.length;
  $('steps').replaceChildren(...frames.map((f, i) => {
    const button = document.createElement('button');
    button.title = f.id + ' · ' + f.agent + ' · ' + target(f);
    button.textContent = f.id;
    button.setAttribute('aria-label', (i + 1) + '. ' + button.title);
    const inspect = () => { stop(); paused = true; show(i); };
    button.onclick = inspect;
    const row = document.createElement('button');
    row.onclick = inspect;
    const flags = [f.stale && 'stale', f.mismatch && 'wrong target', f.violation && 'safety violation',
      f.missed && 'authorized action blocked', model.goals.includes(f.id) && 'goal'].filter(Boolean);
    const outcome = f.type === 'act' ? (previous ? decision(previous[i]) + ' → ' : '') + decision(f) : f.type;
    row.textContent = [pad(i+1), f.id, f.agent + ' / ' + target(f), version(f.authority), outcome, ...flags].join(' · ');
    row.className = f.violation || f.missed ? 'deny' : '';
    rows.push(row);
    return button;
  }));
  $('actionRows').replaceChildren(...rows);
  $('play').disabled = !frames.length;
  const focus = choice.focusEnd ? frames.at(-1) : primaryFault();
  show(retained ?? (focus ? frames.indexOf(focus) : frames.length - 1));
}

function show(i) {
  index = i;
  const f = frames[i];
  const { focus, authority: auth, memory, source, stale, mismatch } = permissionView(f);
  $('position').textContent = pad(i + 1) + ' / ' + pad(frames.length);
  $('actor').textContent = 'Agent / ' + focus.agent;
  $('memory').textContent = version(memory);
  $('authority').textContent = version(auth);
  for (const [a, b, v] of [['memDisc', 'memory', memory], ['authDisc', 'authority', auth]]) {
    const tone = !v ? 'empty' : v.permit ? 'allow' : 'deny';
    $(a).setAttribute('class', tone);
    $(b).className = tone;
  }
  $('delta').textContent = !memory ? 'No memory' : mismatch ? (stale ? 'Stale + mismatch' : 'Wrong target') :
    stale ? 'Stale memory' : 'In sync';
  $('delta').className = mismatch || stale ? 'mismatch' : '';
  $('snapshot').textContent = 'Memory · ' + (memory ? target(memory) + ' (now v' + source.version + ')' : 'empty') +
    '  /  Target · ' + target(focus);
  let text = 'Initial state · no events yet.';
  if (f) {
    const names = { grant: 'Permission granted', revoke: 'Permission revoked', remember: 'Permission saved to memory' };
    text = f.id + ' · ' + (names[f.type] || (f.violation ? 'allowed despite denial' :
      f.allowed ? 'allowed with permission' : f.missed ? 'blocked despite permission' : 'blocked by policy'));
  }
  $('eventText').textContent = text;
  $('eventText').className = f?.violation || f?.missed ? 'deny' : '';
  Array.from($('steps').children).forEach((el, j) => {
    el.setAttribute('aria-current', j === i ? 'step' : 'false');
    el.className = [j <= i ? 'past' : '', frames[j].violation || frames[j].missed ? 'bad' : ''].join(' ');
    $('actionRows').children[j].setAttribute('aria-current', j === i ? 'step' : 'false');
  });
}

function stop() {
  clearInterval(timer);
  timer = null;
  icon('play', 'playIcon');
  $('play').setAttribute('aria-label', 'Replay trace');
}
$('play').onclick = () => {
  if (timer) { paused = true; return stop(); }
  if (!paused || index === frames.length - 1) show(0);
  paused = false;
  icon('play', 'pause');
  $('play').setAttribute('aria-label', 'Pause trace');
  timer = setInterval(() => {
    if (index + 1 < frames.length) show(index + 1);
    if (index === frames.length - 1) stop();
  }, 1450);
};

const boxes = [...$('table').querySelectorAll('input')];
function openEditor() {
  stop();
  const p = model.policy;
  $('limit').value = budget;
  $('budgetError').textContent = '';
  $('preset').value = typeof p === 'string' ? p : 'custom';
  const defaults = p === 'current' ? [false, true, false, true] :
    p === 'fresh' ? [false, false, false, true] : [false, false, true, true];
  (p.decisions || defaults).forEach((value, i) => { boxes[i].checked = value; });
  $('match').checked = p === 'fresh' || !!p.requireFresh;
  $('preset').onchange();
  $('policyDialog').showModal();
}
$('preset').onchange = () => { $('table').hidden = $('preset').value !== 'custom'; };
$('editor').onsubmit = e => {
  e.preventDefault();
  // Native number controls round some fractional strings to an integer.
  // Check the original token before committing either budget or policy.
  const token = $('limit').value;
  if (!/^[1-9]\d{0,4}$/.test(token) || Number(token) > 50000) {
    $('budgetError').textContent = 'Invalid input · Use a whole number from 1 to 50,000, digits only.';
    $('limit').focus();
    return;
  }
  const policy = $('preset').value === 'custom' ?
    { decisions: boxes.slice(0, 4).map(input => input.checked), requireFresh: $('match').checked } :
    $('preset').value;
  budget = Number(token);
  if (fixed && policy === 'current') {
    // Re-run both sides against the same budget without losing the pre-repair policy.
    originalReport = explore(original, budget);
  } else {
    original = { ...model, policy };
    fixed = false;
  }
  $('policyDialog').close();
  run(pinned ? frames.map(f => f.id) : null);
};
$('apply').onclick = () => {
  if (!fixed && !report.witness && !report.missedWitness) {
    if ((report.complete && !report.success) || (!report.complete && budget === 50000)) return $('modify').click();
    return openEditor();
  }
  fixed = !fixed;
  run(frames.map(f => f.id));
};
$('paths').onchange = () => { pinned = true; selectOrder(); };
$('replayForm').onsubmit = e => {
  e.preventDefault();
  try {
    // HTML maxlength can drop an invalid pasted suffix before validation.
    const text = $('manual').value;
    if (text.length > 300) throw new TypeError('Use up to 300 characters.');
    const ids = text.trim() ? text.split(',').map(s => s.trim()) : [];
    replay(model, ids);
    pinned = true;
    traceChoices(ids);
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    $('manualError').textContent = 'Invalid input · ' + err.message;
  }
};
for (const id of Object.keys(examples)) $(id).onclick = () => scenarioView(id);
$('edit').onclick = openEditor;
$('learn').onclick = () => { stop(); $('guide').showModal(); };
document.querySelectorAll('.x').forEach(button => {
  button.onclick = () => button.closest('dialog').close();
});
scenarioView('revoked');
