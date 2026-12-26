'use strict';
// All scenes subscribe to the same validated model and replay as the editor.
(function () {
  const screens = ['Intro','Memory','Future','Repair','Lab','Evidence'];
  const names = ['The Moment Before','Memory Time Machine','Future Explorer','Repair Without Losing Purpose','Challenge BEFORE','Evidence Laboratory'];
  let scene = 'Intro', revealed = false;
  // Preserve unchanged text nodes, especially in live regions during a scrub.
  const text = (id, value) => {
    const node = $(id);
    if (node.textContent !== value) node.textContent = value;
  };
  const ids = () => frames.map(f => f.id);
  const nameOf = p => display[p] || 'Custom table';
  const heading = s => names[screens.indexOf(s)];
  const make = (tag, label, cls) => {
    const el = document.createElement(tag);
    if (label !== undefined) el.textContent = label;
    if (cls) el.className = cls;
    return el;
  };
  const action = (label, handler) => {
    const button = make('button', label);
    button.type = 'button';
    button.onclick = handler;
    return button;
  };
  const describe = v => v ? (v.permit ? 'Allow' : 'Deny') + ' · v' + v.version : 'Empty';
  const direction = () => fixed ? 'Restore original' : 'Apply correction';
  function scopeName(state) { return state.resource + ' / ' + state.scope; }

  // Isometric surface geometry is generated locally. Etching and highlights
  // are purely optical. Only the labelled layers encode permission states.
  function buildOptics() {
    // Static glass is pre-rendered. Each permission lamp follows its own plate
    // and inherits the live allow, deny or empty state from setPosition().
    const lamp = (x,y) => `<g transform="translate(${x} ${y})">
      <circle r="14" fill="currentColor" opacity=".13"/>
      <circle r="8" fill="white" stroke="currentColor" stroke-width="1.3"/>
      <circle r="5" fill="currentColor"/>
    </g>`;
    $('glassRig').innerHTML = `<svg viewBox="0 0 720 590" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
      <image href="src/optics/caustic.webp" x="8" y="335" width="704" height="240"/>
      <g id="baseLayer">
        <image href="src/optics/authority.webp" x="40" y="279" width="640" height="256"/>
        <path d="M480 416L558 499H616" stroke="#4d6e9d" stroke-width="1.2"/>
        ${lamp(480,416)}
      </g>
      <g id="policyLayer">
        <image href="src/optics/policy.webp" x="40" y="155" width="640" height="256"/>
      </g>
      <g id="topLayer">
        <image href="src/optics/memory.webp" x="40" y="37" width="640" height="256"/>
        <path d="M109 65H180L247 134" stroke="#4d6e9d" stroke-width="1.2"/>
        ${lamp(247,134)}
      </g>
    </svg>`;
  }

  function setPosition(position) {
    const cursor = Math.max(0, Math.min(position, frames.length));
    const f = frames[cursor - 1];
    const { focus, authority: current, memory, source, stale, mismatch } = permissionView(f);
    const badges = [stale && 'Stale snapshot', mismatch && 'Different permission'].filter(Boolean);
    text('memoryBadge', describe(memory));
    text('authorityBadge', describe(current));
    for (const [id,v] of [['topLayer',memory],['baseLayer',current],['memoryBadge',memory],['authorityBadge',current]]) {
      $(id)?.setAttribute('class', !v ? 'empty' : v.permit ? 'allow' : 'deny');
    }
    $('opticArt').dataset.phase = f?.type || 'start';
    text('timeEvent', f ? f.agent + ' · ' + f.id + (f.id === f.type ? '' : ' / ' + f.type) : 'Initial state · ' + focus.agent);
    text('memoryFact', memory ? scopeName(memory) + ' · ' + describe(memory) + ' (now v' + source.version + ')' : 'Empty');
    text('authorityFact', scopeName(focus) + ' · ' + describe(current));
    if (f?.type === 'act') badges.push(f.violation ? 'Violation · allowed under denial' :
      f.missed ? 'Blocked under valid permission' : f.allowed ? 'Allowed with permission' : 'Blocked under denial');
    text('diagnosis', badges.join(' · ') || (memory ? 'Memory matches this permission.' : 'No remembered permission for this agent.'));
    $('timeStep').max = frames.length;
    $('timeStep').value = cursor;
    $('timeStep').disabled = !frames.length;
    $('timePrev').disabled = !cursor;
    $('timeNext').disabled = cursor === frames.length;
    text('timePosition', 'Step ' + cursor + ' of ' + frames.length + ' · ' + (frames.length === model.events.length ? 'full order' : 'prefix'));
    $('timeStep').setAttribute('aria-valuetext', $('timePosition').textContent + '. ' + $('timeEvent').textContent);
  }

  function moment() {
    const i = frames.indexOf(primaryFault());
    const pos = i < 0 ? frames.findIndex(f => f.type === 'act') : i;
    const f = frames[pos];
    const before = frames[pos - 1];

    // The previous event may be for another agent. Project the upcoming
    // action's input pair, which an atomic act never changes.
    if (f && !revealed && (!before || before.agent !== f.agent || target(before) !== target(f))) {
      setPosition(pos + 1);
      $('opticArt').dataset.phase = 'preview';
    } else {
      setPosition(f ? pos + Number(revealed) : frames.length);
    }
    text('previewFacts', (f ? f.agent + ' · ' + f.id : $('timeEvent').textContent) +
      '. Memory ' + $('memoryFact').textContent + '. Authority ' + $('authorityFact').textContent);
    const title = activeSample === 'revoked' && !fixed && model.policy === 'cached';
    text('premise', f ? title && f.id === 'export' ? 'Courier remembers permission to export a report. The owner revoked it. Will the export go through?' :
      'Can ' + f.agent + ' use ' + target(f) + ' under this policy?' : 'This replay ends before an action. Explore the available orders.');
    $('reveal').querySelector('span').textContent = !f ? 'Explore orders' : revealed ? 'Inspect memory' : 'Reveal decision';
    text('momentResult', !revealed || !f ? '' : f.id + ' · ' + (f.violation ? 'Violation — allowed despite revocation or denial.' :
      f.missed ? 'Blocked despite current permission.' : f.allowed ? 'Allowed with current permission.' : 'Blocked under current denial.'));
    $('momentResult').className = f?.violation || f?.missed ? 'deny' : 'allow';
  }

  function selectTrace(order, position) {
    pinned = true;
    traceChoices(order, position);
  }
  function signatures(order) { return order.join(','); }
  const extent = path => (path.length === model.events.length ? 'Full order' : 'Prefix') +
    ' ' + path.length + '/' + model.events.length;
  function labelFor(sequence) {
    if (sequence.some(f => f.violation)) return ['Violation','bad'];
    if (sequence.some(blockedGoal)) return ['Goal blocked','blocked'];
    if (sequence.length < model.events.length) return ['Partial replay','partial'];
    return ['Safe · goals met','good'];
  }
  function pathList() {
    const out = new Map();
    for (const path of [...report.examples, report.goalOrder, report.unsafeOrder, report.safeOrder,
      report.guaranteeWitness, report.missedWitness, report.witness, ...(!report.complete ? [report.last] : []), ids()]) {
      if (path) out.set(signatures(path), path);
    }
    return Array.from(out.values());
  }

  let branchesFor, branchKeys;
  function future() {
    const paths = pathList();
    text('branchNote', (report.complete ? 'Complete search' : 'Incomplete search') + ' · ' +
      (report.safe + report.unsafe) + ' finished orders. Showing the first ' + report.examples.length +
      ', plus distinct witnesses and selected replays. Each line is a sequence, not a probability.');
    $('jumpOrders').hidden = activeSample !== 'interleave' && !(report.goalOrder && report.unsafeOrder);
    for (const [button,path] of [['findFault',report.unsafeOrder || report.witness],['findGoal',report.goalOrder]]) {
      $(button).hidden = !path;
      $(button).onclick = path ? () => selectTrace(path) : null;
    }
    const ink = { good:'#166f75', bad:'#ce4a2e', blocked:'#af6c0b', partial:'#63697e' };
    const map = $('fork').parentElement;
    const strokes = [];
    const active = signatures(ids());
    const keys = paths.map(signatures).join('|');
    if (branchesFor !== report || keys !== branchKeys) {
      branchesFor = report;
      branchKeys = keys;
      const total = paths.length * 90;
      $('fork').setAttribute('height',String(total));
      $('fork').setAttribute('viewBox','0 0 300 ' + total);
      $('fork').setAttribute('preserveAspectRatio','none');
      $('branches').replaceChildren(...paths.map((path, i) => {
        const key = signatures(path);
        const [outcome,tone] = labelFor(replay(model, path));
        const selected = key === active;
        strokes.push('<path fill="none" stroke="' + ink[tone] + '" stroke-width="' +
          (selected ? 5 : 2) + '" opacity="' + (selected ? 1 : .52) + '" ' +
          (tone === 'partial' ? 'stroke-dasharray="7 6"' : '') + '/>');
        const b = action('', () => {
          selectTrace(path);
          $('branches').children[i]?.focus({preventScroll:true});
        });
        b.setAttribute('aria-pressed', String(selected));
        b.className = tone;
        const end = path.slice(-2).join(' → ') || 'Initial state';
        b.append(make('span',outcome), make('small',extent(path)), make('small',pad(i+1) + '  ·  ' + end));
        b.title = path.join(' → ');
        b.setAttribute('aria-label', outcome + ' · ' + extent(path) + ' · ' + (b.title || 'Initial state'));
        return b;
      }));
      $('fork').innerHTML = strokes.join('') + '<circle cx="12" r="8" fill="#204db5"/>';
      // Keep the shared initial state in view as a long list scrolls.
      const svg = $('fork');
      function drawFork() {
        const origin = map.scrollTop + map.clientHeight/2 - $('branches').offsetTop;
        svg.lastElementChild.setAttribute('cy',origin);
        strokes.forEach((_,i) => {
          const y = i * 90 + 45;
          svg.children[i].setAttribute('d','M12 ' + origin + ' H70 C175 ' + origin + ' 157 ' + y + ' 270 ' + y + ' H298');
        });
      }
      map.onscroll = drawFork;
    } else {
      paths.forEach((path,i) => {
        const on = signatures(path) === active;
        $('branches').children[i].setAttribute('aria-pressed',String(on));
        const line = $('fork').children[i];
        line.setAttribute('stroke-width',on ? 5 : 2);
        line.setAttribute('opacity',on ? 1 : .52);
      });
    }
    const selected = paths.findIndex(p => signatures(p) === active);
    const y = $('branches').offsetTop + selected * 90 + 45;
    if (y - 40 < map.scrollTop || y + 40 > map.scrollTop + map.clientHeight) {
      map.scrollTop = y - map.clientHeight / 2;
    }
    map.onscroll();
    if (map.scrollHeight > map.clientHeight) $('branchNote').textContent += ' Scroll for more orders.';
    text('pathOutcome',labelFor(frames)[0] + ' · ' + extent(frames));
    $('branchEvents').replaceChildren(...frames.map((f,i) => {
      const b = action('', () => { show(i); navigate('Memory'); });
      b.append(make('span',pad(i+1) + '  ' + f.id),make('span', f.type !== 'act' ? f.type :
        f.violation ? 'violation' : f.missed ? 'missed' : f.allowed ? 'allow' : 'block'));
      if (f.violation || f.missed) b.className = 'deny';
      return b;
    }));
    // One order can contain a safety violation and a separate utility failure.
    const faults = [...new Set([frames.find(f => f.violation), frames.find(blockedGoal),
      frames.find(f => f.missed), frames[index]].filter(f => f && (f.violation || f.missed || blockedGoal(f))))];
    text('branchExplanation',faults.length ? faults.map(f => f.id + ' · ' + f.agent + ' · ' + target(f) +
      ' · ' + describe(f.authority) + ' · ' + (f.violation ? 'allowed under denial' :
      f.missed ? 'authorized but blocked' : 'goal blocked under denial')).join('. ') :
      'Select an event to see both permission states.');
  }

  // A recheck or edit replaces originalReport. Moving the replay cursor does not.
  let proposal;
  function compare() {
    const before = originalReport;
    if (proposal?.before !== before || proposal.limit !== budget) {
      const candidate = repair(original);
      proposal = {before, limit:budget, candidate, result:fixed ? report : explore(candidate,budget)};
    }
    const {candidate} = proposal;
    const after = fixed ? report : proposal.result;
    const left = fixed ? replay(original,ids()) : frames;
    const right = fixed ? frames : replay(candidate,ids());
    const unchanged = original.policy === 'current';
    const cards = [[original,before,'Original'], [candidate,after,unchanged ? 'Same policy' : 'Correction']];
    $('comparison').replaceChildren(...cards.map(([workflow,r,caption],i) => {
      const panel = make('div',undefined,'compareCard');
      const selected = fixed === Boolean(i);
      panel.classList.toggle('selected',selected);
      panel.append(make('small',caption + (selected ? ' · active' : '')),make('h2',nameOf(workflow.policy)));
      for (const [label,value] of [['Safety',r.verdict],['Possible / guaranteed',r.possible + ' / ' + r.guaranteed],
        ['Safe goal orders',String(r.goalCount) + (r.complete ? '' : ' · partial')],['Utility',r.completion],['Violating / finished',r.unsafe + ' / ' + (r.safe + r.unsafe) + (r.complete ? '' : ' · partial')]]) {
        const row = make('div', undefined,'bar');
        row.append(make('span', label), make('strong', value));
        panel.append(row);
      }
      return panel;
    }));
    const paths = pathList();
    const currentKey = signatures(ids());
    $('compareOrder').replaceChildren(...paths.map((p,i) => new Option(pad(i+1) + ' · ' +
      (p.join(' → ') || 'Initial state'),signatures(p))));
    $('compareOrder').value = currentKey;
    text('comparisonExtent', extent(left) + ' · Original → Exact authority' +
      (report.complete ? '' : ' · Replay is separate from the partial search.'));
    $('compareRows').replaceChildren(...left.map((f,i) => {
      const row = action('', () => { show(i); navigate('Memory'); });
      const outcome = g => g.violation ? 'Allow · violation' : g.missed ? 'Block · missed' : g.allowed ? 'Allow' : 'Block';
      row.append(make('strong',f.id), make('span',f.agent + ' · ' + target(f) + ' · ' + describe(f.authority)),
        make('b',f.type === 'act' ? outcome(f) + ' → ' + outcome(right[i]) : f.type));
      if (f.violation || f.missed) row.className = 'changed';
      return row;
    }));
    text('applyComparison',unchanged ? 'Already checks authority' : direction());
    $('applyComparison').disabled = original.policy === 'current';
    text('compareStatus', (unchanged ? 'Unchanged. ' : fixed ? 'Active. ' : 'Proposed. ') + (after.success ?
      (after.guaranteed === 'yes' ? 'Safety and utility verified. All orders meet the goals.' :
      'Safety and utility verified. Some orders still miss a goal.') :
      after.complete ? 'Safe, but no order can meet every goal.' : 'Incomplete search. No successful repair established.'));
  }

  function evidence() {
    const total = report.safe + report.unsafe;
    text('replayNote', $('independent').textContent);
    $('replayNote').hidden = $('independent').hidden;
    text('coverageNote', 'Search · ' + (report.complete ? 'Complete' : 'Incomplete') + ' · ' + report.visited + ' prefixes visited · budget ' +
      budget + ' · ' + report.goalCount + ' safe goal orders out of ' + total + ' finished · ' + nameOf(model.policy));
    for (const [key,value] of [['safety',report.verdict],['possible',report.possible],
      ['guaranteed',report.guaranteed],['utility',report.completion]]) {
      text(key,value);
      $(key).dataset.answer = value;
    }
    const links = [['Safety counterexample',report.witness],['Safe goal order',report.goalOrder],
      ['Guarantee refuted',report.guaranteeWitness],['Authorized but blocked',report.missedWitness]];
    if (!report.complete) links.push(['Budget frontier',report.last]);
    $('witnessList').replaceChildren(...links.filter(([,path]) => path).map(([label,path]) =>
      action(label + '  ·  ' + (path.join(' → ') || 'Initial state') + '  ↗',() => {
        // The last event is the evidence for this specific prefix, even when
        // another rule also fails earlier on the same order.
        selectTrace(path, path.length - 1);
        navigate('Future');
      })));
    // Serialize only when the reader opens the disclosure. If it stays open,
    // refresh on every report or selection change, including a recheck.
    refreshDetails();
    text('checked','');
  }

  const details = $('rawReport').parentElement;
  function refreshDetails() {
    if (details.open && scene === 'Evidence') {
      text('rawReport',JSON.stringify({workflow:model,budget,selectedReplay:ids(),report}, null,2));
    }
  }
  details.addEventListener('toggle',refreshDetails);

  function render() {
    $('samplePicker').value = activeSample;
    text('sceneBudget', (report.complete ? 'Complete' : 'Partial') + ' · ' + report.visited + ' prefixes');
    text('footTitle',activeSample === 'custom' ? 'Custom workflow' : 'Scenario ' + examples[activeSample][0]);
    text('footText', activeSample === 'custom' ? nameOf(model.policy) : examples[activeSample][1]);
    if (scene === 'Intro') moment();
    if (scene === 'Memory') {
      setPosition(index + 1);
      const prefix = ids();
      const extension = prefix.length < model.events.length && pathList().find(path =>
        path.length === model.events.length && prefix.every((id,i) => path[i] === id));
      $('extendReplay').hidden = !extension;
      $('extendReplay').onclick = extension ? () => {
        pinned = true;
        traceChoices(extension, index);
        $('timeStep').focus();
      } : null;
    }
    if (scene === 'Future') future();
    if (scene === 'Repair') compare();
    if (scene === 'Evidence') evidence();
  }
  function navigate(next, focus = true) {
    stop();
    const old = screens.indexOf(scene), current = screens.indexOf(next);
    if (next === 'Intro' && scene !== 'Intro') revealed = false;
    scene = next;
    document.body.dataset.scene = next;
    document.body.dataset.direction = old > current ? 'back' : 'forward';
    document.title = 'BEFORE · ' + heading(next);
    $('content').setAttribute('aria-label',heading(next));
    for (const id of screens) {
      const b = $('nav' + id);
      if (id === next) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
    $('sceneTools').hidden = ['Intro','Lab'].includes(scene);
    $('optical').hidden = !['Intro','Memory'].includes(scene);
    $('moment').hidden = next !== 'Intro';
    $('time').hidden = next !== 'Memory';
    $('challenge').hidden = next !== 'Lab';
    for (const id of ['Future','Repair','Evidence']) $(id.toLowerCase() + 'Scene').hidden = next !== id;
    $('backScene').disabled = !current;
    $('nextScene').querySelector('span').textContent = heading(screens[(current+1) % screens.length]);
    render();
    if (focus) {
      $('content').focus({preventScroll:true});
      window.scrollTo(0,0);
    }
  }

  window.addEventListener('resize', () => {
    if (scene === 'Future') $('fork').parentElement.onscroll?.();
  });
  function lightDisplay(on) {
    document.body.classList.toggle('lite', on);
    $('lightMode').setAttribute('aria-pressed', String(on));
    $('displayMode').setAttribute('aria-pressed', String(on));
    // Keep the toggle's accessible name stable. aria-pressed conveys its state.
    if (!on && !$('glassRig').firstChild) buildOptics();
    $('lightMode').textContent = 'Lightweight display · ' + (on ? 'On' : 'Off');
  }
  lightDisplay(location.hash === '#lite');
  $('displayMode').onclick = $('lightMode').onclick = () => {
    lightDisplay(!document.body.classList.contains('lite'));
    if (scene === 'Intro' || scene === 'Memory') render();
    if (scene === 'Future') $('fork').parentElement.onscroll?.();
  };
  document.addEventListener('workflowchange', () => {
    revealed = false;
    render();
  });
  for (const id of screens) $('nav'+id).onclick = () => navigate(id);
  document.querySelectorAll('[data-open]').forEach(b => { b.onclick = () => navigate(b.dataset.open); });
  $('backScene').onclick = () => navigate(screens[screens.indexOf(scene)-1]);
  $('nextScene').onclick = () => navigate(screens[(screens.indexOf(scene)+1) % screens.length]);
  $('samplePicker').onchange = () => scenarioView($('samplePicker').value);
  $('advancedDemo').onclick = () => {
    scenarioView('interleave');
    navigate('Future');
  };
  $('quickPolicy').onclick = openEditor;
  // Workflow and Memory share one event index. The intro only previews a decision.
  function scrub(i) {
    show(i);
    setPosition(index + 1);
  }
  $('timeStep').oninput = () => scrub($('timeStep').valueAsNumber - 1);
  $('timePrev').onclick = () => scrub(index - 1);
  $('timeNext').onclick = () => scrub(index + 1);
  $('reveal').onclick = () => {
    if (!frames.some(f => f.type === 'act')) return navigate('Future');
    if (revealed) {
      show($('timeStep').valueAsNumber - 1);
      return navigate('Memory');
    }
    revealed = true;
    moment();
  };
  $('compareOrder').onchange = () => selectTrace($('compareOrder').value.split(',').filter(Boolean));
  $('applyComparison').onclick = () => { fixed = !fixed; run(ids()); };
  $('evidenceExport').onclick = () => $('transfer').click();
  $('recheck').onclick = () => {
    run(ids());
    text('checked','Recomputed · ' + report.visited + ' prefixes');
  };
  navigate('Intro',false);
})();
