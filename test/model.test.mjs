import test from 'node:test';
import assert from 'node:assert/strict';
import { createModel } from '../model.mjs';

const seed = { workspaceId: 'T1', sections: [{ name: 'Home', emojiOrder: ['🏢', '🤝'],
  channels: [{ id: 'C1', name: 'one', emoji: '🤝' }, { id: 'C2', name: 'two', emoji: '🏢' }] }] };
const sections = [{ id: 'L1', name: 'Home', custom: true }, { id: 'L2', name: 'Customers', custom: true }];
const initial = { workspaceId: 'T1', hydrated: true, sections, channels: [
  { id: 'C1', name: 'one', member: true, sectionId: 'L1' },
  { id: 'C2', name: 'two', member: true, sectionId: 'L1' },
  { id: 'C3', name: 'customer', member: true, sectionId: 'L2' },
] };

test('imports Customers before discovering unmapped channels', () => {
  const model = createModel(seed); model.reconcile(initial);
  assert.deepEqual(model.unorganized(), []);
  assert.equal(model.binding('C3').sectionId, 'L2');
});
test('orders by emoji then current name, including renames', () => {
  const model = createModel(seed); model.reconcile(initial);
  assert.deepEqual(['C1', 'C2'].sort((a, b) => model.compare('L1', a, b)), ['C2', 'C1']);
  model.assign('C2', 'L1', '🤝');
  model.reconcile({ ...initial, channels: initial.channels.map(c => c.id === 'C1' ? { ...c, name: 'zzz' } : c) });
  assert.deepEqual(['C1', 'C2'].sort((a, b) => model.compare('L1', a, b)), ['C2', 'C1']);
  assert.equal(model.binding('C1').emoji, '🤝');
});
test('keeps muted channels last within their emoji group, with each set alphabetical', () => {
  const model = createModel(seed);
  const channels = [
    { id: 'C1', name: 'alpha', muted: true },
    { id: 'C2', name: 'bravo', muted: false },
    { id: 'C3', name: 'charlie', muted: true },
    { id: 'C4', name: 'delta' },
    { id: 'C5', name: 'aardvark', muted: true },
    { id: 'C6', name: 'zulu', muted: false },
  ].map(c => ({ ...c, member: true, sectionId: 'L1' }));
  model.reconcile({ ...initial, channels });
  for (const c of channels) model.assign(c.id, 'L1', ['C5', 'C6'].includes(c.id) ? '🤝' : '🏢');
  const sorted = () => channels.map(c => c.id).sort((a, b) => model.compare('L1', a, b));
  assert.deepEqual(sorted(), ['C2', 'C4', 'C1', 'C3', 'C6', 'C5']);
  const saved = model.serialize();
  model.reconcile({ ...initial, channels: channels.map(c => c.id === 'C1' ? { ...c, muted: false } : c) });
  assert.deepEqual(sorted(), ['C1', 'C2', 'C4', 'C3', 'C6', 'C5']);
  assert.deepEqual(model.serialize(), saved);
  model.reconcile({ ...initial, channels: channels.map(c => c.id === 'C2' ? { ...c, muted: true } : c) });
  assert.deepEqual(sorted(), ['C4', 'C1', 'C2', 'C3', 'C6', 'C5']);
});
test('hidden, unknown, missing, and unhydrated channels never erase bindings', () => {
  const model = createModel(seed); model.reconcile(initial);
  model.reconcile({ ...initial, channels: [] });
  model.reconcile({ ...initial, channels: [{ id: 'C1', member: false, unknown: true }] });
  model.reconcile({ ...initial, hydrated: false, channels: [{ id: 'C1', member: false }] });
  model.reconcile({ ...initial, channels: [{ id: 'C1' }] });
  assert.equal(model.binding('C1').emoji, '🤝');
});
test('confirmed departure clears assignment and rejoin stays unorganized across restart', () => {
  const model = createModel(seed); model.reconcile(initial);
  model.reconcile({ ...initial, channels: [{ ...initial.channels[0], member: false }] });
  assert.equal(model.binding('C1'), undefined);
  const restored = createModel(seed, model.serialize());
  restored.reconcile({ ...initial, channels: initial.channels.map(c => c.id === 'C1' ? { ...c, sectionId: undefined } : c) });
  assert.deepEqual(restored.unorganized().map(c => c.id), ['C1']);
});
test('uses native section membership even when a channel has no saved emoji preference', () => {
  const model = createModel(seed); model.reconcile(initial);
  const channel = { id: 'C4', name: 'new', member: true };
  model.reconcile({ ...initial, channels: [...initial.channels, channel] });
  assert.deepEqual(model.unorganized(), [channel]);
  model.reconcile({ ...initial, channels: [...initial.channels, { ...channel, sectionId: 'L1' }] });
  assert.equal(model.binding('C4'), undefined);
  assert.deepEqual(model.unorganized(), []);

  model.assign('C4', 'L1', '🚧');
  model.reconcile({ ...initial, channels: [...initial.channels, channel] });
  assert.equal(model.emoji('C4'), '🚧');
  assert.deepEqual(model.unorganized(), [channel]);
  assert.deepEqual(model.autoCandidates(), []);
});
test('native moves are adopted and emoji order persists', () => {
  const model = createModel(seed); model.reconcile(initial);
  model.reconcile({ ...initial, channels: [{ ...initial.channels[0], sectionId: 'L2' }] });
  assert.equal(model.binding('C1').sectionId, 'L2');
  assert.deepEqual(model.order('L2'), ['🤝']);
  model.reorder('L1', '🤝', -1); assert.deepEqual(model.order('L1'), ['🤝', '🏢']);
});
test('rejects invalid emoji, cross-workspace state, and nonmember assignments', () => {
  const model = createModel(seed); model.reconcile(initial);
  for (const emoji of ['hello', '<img>', '🔥🔥', '']) assert.equal(model.validEmoji(emoji), false);
  for (const emoji of ['🧑‍💻', '🎛️', '🇺🇸', '1️⃣']) assert.equal(model.validEmoji(emoji), true);
  assert.throws(() => model.assign('C9', 'L1', '🔥'));
  assert.throws(() => createModel({ ...seed, workspaceId: 'T2' }, model.serialize()));
});
test('rejects malformed persisted bindings and orders without modifying the original', () => {
  const model = createModel(seed); model.reconcile(initial);
  for (const corrupt of [s => { s.bindings.C1 = null; }, s => { s.orders.L1 = '🔥'; },
    s => { s.orders.L1 = ['🔥', '🔥']; }, s => { s.seen.C1 = 'true'; }]) {
    const saved = model.serialize(); corrupt(saved);
    assert.throws(() => createModel(seed, saved), /malformed/);
  }
  assert.equal(model.binding('C1').emoji, '🤝');
});
test('accepts Slack local section identifiers when restoring saved orders', () => {
  const model = createModel(seed);
  model.reconcile({ ...initial, sections: [...sections, { id: 'local_coding_channels', name: 'Coding', custom: false }] });
  assert.doesNotThrow(() => createModel(seed, model.serialize()));
});
test('archived channels stay out of Unorganized without deleting their assignments', () => {
  const model = createModel(seed); model.reconcile(initial);
  model.reconcile({ ...initial, channels: [
    { ...initial.channels[0], archived: true },
    { id: 'C4', name: 'archived-unassigned', member: true, archived: true },
  ] });
  assert.deepEqual(model.unorganized(), []);
  assert.equal(model.binding('C1').emoji, '🤝');
  model.reconcile({ ...initial, channels: [...initial.channels, { id: 'C4', name: 'restored', member: true, archived: false }] });
  assert.deepEqual(model.unorganized().map(c => c.id), ['C4']);
});

test('keeps group DM settings local and excludes groups from Unorganized and channel rules', () => {
  const old = createModel(seed).serialize();
  delete old.groupDMs;
  const model = createModel(seed, old);
  const dm = { id: 'D1', groupDM: true, name: 'task-group', member: true };
  model.reconcile({ ...initial, channels: [...initial.channels, dm] });
  assert.deepEqual(model.unorganized(), []);
  model.setAutoRules([{ pattern: 'task-.*', sectionId: 'L2', emoji: '📌' }]);
  const active = { ...initial, channels: [...initial.channels, { ...dm, sectionId: 'direct_messages' }],
    sections: [...sections, { id: 'direct_messages', custom: false }] };
  model.reconcile(active);
  model.setGroupDM(dm.id, { alias: '  Project chat  ', emoji: '🚀', hidden: true });
  assert.equal(model.name(dm), 'Project chat');
  assert.equal(model.emoji(dm.id), '🚀');
  assert.equal(model.binding(dm.id), undefined);
  assert.deepEqual(model.unorganized(), []);
  assert.deepEqual(model.order('direct_messages'), []);
  assert.deepEqual(model.autoCandidates(), []);
  assert.deepEqual(model.autoCandidates(true), []);
  assert.throws(() => model.setGroupDM('C1', { alias: 'Alias', emoji: '', hidden: false }));

  const restored = createModel(seed, model.serialize());
  restored.reconcile({ ...initial, channels: [...initial.channels, { ...dm, sectionId: 'L2' }] });
  assert.equal(restored.groupDM(dm.id).hidden, true);
  assert.deepEqual(restored.unorganized(), []);
  assert.deepEqual(restored.order('L2'), ['🚀']);
  restored.reconcile({ ...initial, channels: [{ ...dm, member: false, unknown: true }] });
  assert.equal(restored.emoji(dm.id), '🚀');
  restored.reconcile({ ...initial, channels: [{ ...dm, member: false }] });
  assert.equal(restored.groupDM(dm.id), undefined);
});
