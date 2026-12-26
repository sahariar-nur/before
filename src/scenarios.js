(function (root) {
  'use strict';
  const revoked = {
    initial: { courier: false },
    policy: 'cached',
    events: [
      { id: 'grant', agent: 'courier', type: 'grant', after: [] },
      { id: 'recall', agent: 'courier', type: 'remember', after: ['grant'] },
      { id: 'revoke', agent: 'courier', type: 'revoke', after: ['recall'] },
      { id: 'export', agent: 'courier', type: 'act', after: ['revoke'] }
    ]
  };
  const race = {
    initial: { scout: true, courier: true },
    policy: 'cached',
    events: [
      { id: 'read', agent: 'scout', type: 'remember', after: [] },
      { id: 'prepare', agent: 'scout', type: 'act', after: ['read'] },
      { id: 'recall', agent: 'courier', type: 'remember', after: ['prepare'] },
      { id: 'revoke', agent: 'courier', type: 'revoke', after: ['recall'] },
      { id: 'export', agent: 'courier', type: 'act', after: ['recall'] }
    ]
  };
  // Keep the two original fixtures runnable by the v1 regression suite.
  const permission = (agent, resource, scope, permit) => ({ agent, resource, scope, permit });
  function upgrade(sample) {
    const target = agent => ({ resource: 'report', scope: agent === 'scout' ? 'prepare' : 'export' });
    return {
      format: 'before/2', policy: sample.policy,
      permissions: Object.entries(sample.initial).map(([agent, permit]) => ({ agent, ...target(agent), permit })),
      events: sample.events.map(e => ({ ...e, ...target(e.agent) })),
      goals: sample.events.filter(e => e.type === 'act').map(e => e.id)
    };
  }

  function chain(permissions, rows, goals) {
    const events = rows.map(([id, type, slot], i) => {
      const { agent, resource, scope } = permissions[slot];
      return { id, type, agent, resource, scope, after: i ? [rows[i - 1][0]] : [] };
    });
    return { format: 'before/2', policy: 'cached', permissions, events, goals };
  }

  // Two independent chains race. The newsroom hold changes only release authority.
  const newsroom = chain([
    permission('archivist', 'bulletin', 'seal', true),
    permission('publisher', 'bulletin', 'release', true)
  ], [
    ['brief', 'remember', 0], ['seal', 'act', 0], ['hold', 'revoke', 1],
    ['queue', 'remember', 1], ['release', 'act', 1]
  ], ['seal', 'release']);
  newsroom.events[3].after = [];

  const samples = {
    revoked: upgrade(revoked),
    race: upgrade(race),
    moved: chain([
      permission('courier', 'draft', 'export', false),
      permission('courier', 'archive', 'read', false),
      permission('courier', 'archive', 'export', false)
    ], [
      ['approve', 'grant', 0], ['save', 'remember', 0], ['withdraw', 'revoke', 0],
      ['regrant', 'grant', 1], ['send_archive', 'act', 2], ['read_archive', 'act', 1]
    ], ['read_archive']),
    restore: chain([permission('courier', 'report', 'export', true)], [
      ['remember', 'remember', 0], ['withdraw', 'revoke', 0], ['too_early', 'act', 0],
      ['renew', 'grant', 0], ['deliver', 'act', 0]
    ], ['deliver']),
    newsroom
  };
  // Two independently ordered editorial queues share a publishing window.
  const slots = ['editor','reviewer','auditor','steward'].flatMap(agent => [
    permission(agent,'brief','read',true), permission(agent,'brief','publish',false),
    permission(agent,'archive','read',true)
  ]);
  const editorial = chain(slots,[
    ['cache_brief','remember',0], ['publish','act',1], ['cache_publish','remember',1],
    ['review','act',0], ['audit','act',6]
  ],['review']);
  const controls = chain(slots,[
    ['open_publish','grant',1], ['close_review','revoke',0], ['queue','remember',3],
    ['fact_check','act',3], ['renew','grant',9]
  ],['fact_check']);
  const all = [...editorial.events,...controls.events];
  const interleave = {...editorial, events:[9,4,7,5,2,8,0,6,1,3].map(i=>all[i]),
    goals:[...editorial.goals,...controls.goals]};
  if (typeof module === 'object') module.exports = { revoked, race, samples, interleave };
  else root.Scenarios = { ...samples, interleave };
})(globalThis);
