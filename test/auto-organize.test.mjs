import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { createAutoOrganizer } from '../auto-organize.mjs';
import { createModel } from '../model.mjs';

const seed = { workspaceId: 'T1', sections: [] };
const sections = [{ id: 'L1', custom: true }, { id: 'L2', custom: true }, { id: 'channels', custom: false }];
const task = { id: 'C1', name: 'task-example', member: true, sectionId: 'channels' };
const warroom = { id: 'C2', name: 'sales-example-warroom', member: true, sectionId: 'channels' };
const rules = [
  { pattern: 'task-.*', sectionId: 'L1', emoji: '💼' },
  { pattern: 'sales-.*-warroom', sectionId: 'L2', emoji: '🚧' },
  { pattern: '.*-warroom', sectionId: 'L1', emoji: '' },
];

function setup(t, channels = [], saved) {
  const model = createModel(seed, saved);
  const snapshots = { workspaceId: 'T1', hydrated: true, sections, channels };
  const setChannels = next => { snapshots.channels = next; model.reconcile(snapshots); };
  const calls = [];
  const adapter = {
    canAutoMove: () => true,
    snapshot: () => snapshots,
    refresh: () => model.reconcile(snapshots),
    async move(id, sectionId, options) {
      calls.push({ id, sectionId, options });
      snapshots.channels = snapshots.channels.map(channel => channel.id === id ? { ...channel, sectionId } : channel);
    },
  };

  let scans = 0;
  class TestWorker {
    constructor(url) { this.source = resolveObjectURL(url); }
    async postMessage(data) {
      scans++;
      const self = { postMessage: result => this.onmessage({ data: result }) };
      new Function('self', await this.source.text())(self);
      self.onmessage({ data });
    }
    terminate() {}
  }
  const factory = new Function('Worker', `return (${createAutoOrganizer.toString()})`)(TestWorker);
  const organizer = factory(model, adapter, () => {});
  t.after(organizer.stop);
  setChannels(channels);
  return { model, adapter, organizer, setChannels, calls, scans: () => scans };
}

test('previews existing unassigned channels and applies full-name rules in order to new joins', async t => {
  const { model, organizer, setChannels, calls, scans } = setup(t, [task]);
  model.setAutoRules(rules);
  await organizer.refresh();
  assert.deepEqual(calls, []);
  assert.deepEqual(await organizer.preview(), [{ channel: task, rule: rules[0] }]);

  setChannels([task, warroom,
    { ...warroom, id: 'C3', name: 'sales-example-warroom-archive' },
    { ...warroom, id: 'C4', sectionId: 'L1' },
    { ...warroom, id: 'C5', archived: true }]);
  await organizer.refresh();
  assert.deepEqual(calls, [{ id: 'C2', sectionId: 'L2', options: { automatic: true } }]);
  assert.deepEqual(model.binding('C2'), { sectionId: 'L2', emoji: '🚧', automatic: true });
  assert.deepEqual(model.order('L2'), ['🚧']);
  const before = scans();
  await organizer.refresh();
  assert.equal(scans(), before);
});

test('restores an acknowledged native move without dispatching or matching it again', async t => {
  const { model, setChannels } = setup(t);
  model.setAutoRules(rules);
  setChannels([warroom]);
  model.setAutoMove(warroom.id, rules[1]);
  const moved = { ...warroom, sectionId: 'L2' };
  const restored = setup(t, [moved], model.serialize());
  assert.deepEqual(restored.model.unorganized(), []);
  await restored.organizer.refresh();
  assert.deepEqual(restored.calls, []);
  assert.equal(restored.scans(), 0);
  assert.equal(restored.model.binding(warroom.id).emoji, '🚧');

  restored.setChannels([warroom]); // Native Undo.
  assert.deepEqual(restored.model.unorganized(), [warroom]);
  assert.deepEqual(await restored.organizer.preview(), []);
  assert.equal(restored.scans(), 0);

  restored.setChannels([{ ...warroom, member: false }]);
  restored.setChannels([warroom]);
  await restored.organizer.refresh();
  assert.equal(restored.calls.length, 1);
  assert.equal(restored.scans(), 1);
});

test('migrates older settings and rejects invalid rule updates without replacing saved rules', t => {
  const { model } = setup(t);
  const old = model.serialize();
  delete old.autoRules;
  delete old.autoPending;
  delete old.autoHandled;
  const migrated = createModel(seed, old);
  assert.deepEqual(migrated.autoRules(), []);
  migrated.setAutoRules(rules);
  for (const pattern of ['[', 'task)|sales(?:']) {
    assert.throws(() => migrated.setAutoRules([{ ...rules[0], pattern }]), /valid regular expression/);
  }
  assert.deepEqual(migrated.autoRules(), rules);
});
