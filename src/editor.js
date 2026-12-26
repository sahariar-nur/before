'use strict';
// Draft rows are separate from the running workflow. An event is linked to a
// permission row, so renaming that row consistently updates all of its users.
(function () {
  const permissions = $('permissionRows'), events = $('eventRows');
  const children = parent => Array.from(parent.children);
  const field = (row, name) => row.querySelector('[name="' + name + '"]');
  let serial = 0;

  function makeRow(parent) {
    const row = document.createElement('div');
    row.className = 'draftRow';
    parent.append(row);
    return row;
  }

  function control(row, title, name, value, options) {
    const label = document.createElement('label');
    label.textContent = title;
    const input = document.createElement(options ? 'select' : 'input');
    input.name = name;
    if (options) {
      for (const option of options) input.add(new Option(option, option));
      input.value = value;
    } else if (typeof value === 'boolean') {
      input.type = 'checkbox';
      input.checked = value;
    } else {
      input.value = value;
      input.autocomplete = 'off';
      input.spellcheck = false;
    }
    label.append(input);
    row.append(label);
    return input;
  }

  function removeButton(row, label) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'plain';
    button.setAttribute('aria-label', 'Remove ' + label);
    button.textContent = 'Remove';
    button.onclick = () => { row.remove(); refresh(); };
    row.append(button);
  }

  function refresh() {
    const rows = children(permissions);
    $('addPermission').disabled = rows.length >= 12;
    $('addEvent').disabled = events.children.length >= 10;
    for (const row of children(events)) {
      const select = field(row, 'permission');
      const value = select.value;
      select.replaceChildren(new Option('Choose permission', ''));
      for (const p of rows) {
        const name = ['agent','resource','scope'].map(k => field(p, k).value).join(' / ');
        select.add(new Option(name, p.dataset.key));
      }
      // A deleted permission must never silently retarget an existing action.
      select.value = rows.some(p => p.dataset.key === value) ? value : '';
      const goal = field(row, 'goal');
      goal.disabled = field(row, 'type').value !== 'act';
      if (goal.disabled) goal.checked = false;
    }
  }

  function addPermission(p) {
    const row = makeRow(permissions);
    row.dataset.key = String(++serial);
    for (const k of ['agent','resource','scope']) control(row, k, k, p[k]).oninput = refresh;
    control(row, 'Allow', 'permit', p.permit);
    removeButton(row, 'permission');
    refresh();
    return row.dataset.key;
  }

  function addEvent(e, key, goal) {
    const row = makeRow(events);
    control(row, 'ID', 'id', e.id);
    control(row, 'Event', 'type', e.type, ['remember','grant','revoke','act']).onchange = refresh;
    const selection = control(row, 'Permission', 'permission', '', []);
    control(row, 'After', 'after', e.after.join(', '));
    control(row, 'Goal', 'goal', goal);
    removeButton(row, 'event');
    refresh();
    selection.value = key || '';
  }

  function populate(workflow) {
    permissions.replaceChildren();
    events.replaceChildren();
    $('buildError').textContent = '';
    const keys = workflow.permissions.map(addPermission);
    for (const e of workflow.events) {
      const i = workflow.permissions.findIndex(p => p.agent === e.agent && target(p) === target(e));
      addEvent(e, keys[i], workflow.goals.includes(e.id));
    }
  }

  function readDraft() {
    const byKey = new Map();
    for (const row of children(permissions)) {
      const data = { permit: field(row, 'permit').checked };
      for (const k of ['agent','resource','scope']) data[k] = field(row, k).value.trim();
      byKey.set(row.dataset.key, data);
    }
    const goals = [];
    const list = children(events).map((row, i) => {
      const p = byKey.get(field(row, 'permission').value);
      if (!p) throw new TypeError('Select a permission for event ' + (i + 1) + '.');
      const { agent, resource, scope } = p;
      const id = field(row, 'id').value.trim();
      const deps = field(row, 'after').value.trim();
      if (field(row, 'goal').checked) goals.push(id);
      return { id, agent, resource, scope, type: field(row, 'type').value,
        after: deps ? deps.split(',').map(s => s.trim()) : [] };
    });
    return { format: 'before/2', policy: model.policy, permissions: [...byKey.values()], events: list, goals };
  }

  $('modify').onclick = () => {
    stop();
    populate(model);
    $('builder').showModal();
  };
  $('addPermission').onclick = () => addPermission({ agent: '', resource: '', scope: '', permit: false });
  $('addEvent').onclick = () => addEvent({ id: '', type: 'act', after: [] }, null, false);
  $('blank').onclick = () => {
    populate({ permissions: [], events: [], goals: [] });
    const key = addPermission({ agent: '', resource: '', scope: '', permit: false });
    addEvent({ id: '', type: 'act', after: [] }, key, true);
    field(permissions.firstChild, 'agent').focus();
  };

  function submit(id, dialog, error, read) {
    $(id).onsubmit = e => {
      e.preventDefault();
      try {
        const data = read();
        adopt(data.workflow, data.budget, data.trace);
        $(dialog).close();
      } catch (err) {
        if (!(err instanceof TypeError)) throw err;
        $(error).textContent = 'Invalid input · ' + err.message + ' Active workflow unchanged.';
      }
    };
  }
  submit('buildForm','builder','buildError', () => ({ workflow: readDraft(), budget }));
  submit('exchangeForm','exchange','jsonError', () => Exchange.decode($('json').value));
  $('transfer').onclick = () => {
    stop();
    $('jsonError').textContent = '';
    $('json').value = Exchange.encode(model, budget, frames.map(f => f.id));
    $('exchange').showModal();
  };
  $('selectText').onclick = () => $('json').select();
})();
