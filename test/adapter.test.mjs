import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdapter } from '../adapter.mjs';
import { createModel } from '../model.mjs';

function setup(t, createThreadAttention, findThunk) {
  class ChannelRow {
    constructor(id, section) {
      this.key = this.id = id;
      this.type = 'channel';
      this.height = 28;
      this.channelSection = section;
      this.parentRowKey = `sectionHeading-${section.id}`;
    }
    get 'aria-level'() { return 2; }
    renderRow() { return { type: 'channel', props: { id: this.id, section: this.channelSection.id } }; }
  }
  class ChannelSidebar {
    render() { return this.props; }
    forceUpdate() { this.result = this.render(); }
  }

  const sidebar = new ChannelSidebar();
  const nativeCalls = [];
  const open = { id: 'L1', name: 'Open', type: 'standard' };
  const closed = { id: 'L2', name: 'Closed', type: 'standard' };
  const defaultSection = { id: 'channels', name: 'Channels', type: 'channels' };
  const directSection = { id: 'direct_messages', name: 'Direct messages', type: 'direct_messages' };
  const section = (channelSection, channelsAssociatedOrdered, isCollapsed = false) =>
    ({ channelSection, channelsAssociatedOrdered, isCollapsed });
  const heading = (channelSection, channelIds = []) => ({
    type: 'sectionHeading', key: `sectionHeading-${channelSection.id}`, channelSection, 'aria-level': 1,
    channelIds, menuChannelIds: channelIds,
  });
  sidebar.props = {
    teamId: 'T1', rows: [{ type: 'pageLink', 'aria-level': 1 }, heading(open, ['C1', 'C3']), new ChannelRow('C1', open),
      new ChannelRow('C3', open), heading(closed, ['C2']), heading(defaultSection, ['C7']), new ChannelRow('C7', defaultSection),
      heading(directSection, ['D1', 'D2']), new ChannelRow('D1', directSection), new ChannelRow('D2', directSection)],
    sidebarSections: {
      L1: section(open, ['C1', 'C3', 'C4', 'C5', 'C6', 'C8']),
      L2: section(closed, ['C2'], true),
      channels: section(defaultSection, ['C7']),
      direct_messages: section(directSection, ['D1', 'D2']),
    },
    rowSectionPositioning: { rowPosition: {} },
    unreadIds: ['C1', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'D1', 'D2'],
    mentionIds: ['C2', 'C4', 'C8', 'D1'],
    setChannelSectionCollapsed: args => nativeCalls.push(args),
  };
  const member = name => ({ name, is_member: true });
  const state = {
    channelSections: { hasChannelSectionsBeenHydrated: true },
    channels: Object.assign(Object.create({ C2: member('a-closed') }), {
      C1: member('b-open'), C3: member('c-ordinary-unread'), C4: member('d-muted'),
      C5: { ...member('e-archived'), is_archived: true }, C6: { is_member: false },
      C7: member('f-unorganized'), C8: member('g-disabled-notifications'),
      C9: { name: 'h-group-dm', is_mpim: true }, D1: { name: 'i-dm', is_im: true },
      D2: { name: 'j-muted-dm', is_im: true },
    }),
    mutedChannels: { C4: { isMuted: true }, D2: { isMuted: true } },
    prefs: { user: { all_notifications_prefs: {
      global: { global_desktop: 'mentions_dms' },
      channels: { C1: { desktop: 'everything' }, C5: { desktop: 'everything' },
        C6: { desktop: 'everything' }, C7: { desktop: 'everything' }, C8: { desktop: 'nothing' } },
    } } },
  };
  const store = { getState: () => state, subscribe: () => () => {}, dispatch: action => action(sidebar.props, nativeCalls) };
  const tree = { __reactFiber$test: {
    type: ChannelSidebar, stateNode: sidebar, return: { memoizedProps: { store } },
  } };
  const document = { querySelector: () => tree, querySelectorAll: () => [] };
  class Observer {
    observe() {}
    disconnect() {}
  }
  // Evaluate the stringified factory just as the renderer bundle does.
  const factory = new Function('document', 'MutationObserver', `return (${createAdapter.toString()})`)(document, Observer);
  const model = createModel({ workspaceId: 'T1', sections: [] });
  const adapter = factory(model, () => {}, message => assert.fail(message), createThreadAttention, findThunk);
  t.after(() => adapter.stop());
  return {
    sidebar, adapter, model, nativeCalls, state,
    rows: () => sidebar.result.rows,
    attention: () => sidebar.result.rows.find(row => row['aria-label'] === 'Needs Attention'),
  };
}

test('promotes unread unmuted channels and DMs, including conversations with no visible row', t => {
  const { rows, attention, model, adapter, sidebar } = setup(t);
  const group = attention();
  assert.equal(rows()[1], group);
  const promoted = ['C2', 'C1', 'C3', 'C7', 'C8', 'C9', 'D1'];
  assert.deepEqual(group.channelIds, promoted);
  assert.equal(adapter.status().needsAttention, promoted.length);
  assert.deepEqual(rows().filter(row => row.type === 'channel').map(row => row.id), [...promoted, 'D2']);
  assert.deepEqual(rows().slice(2, 2 + promoted.length).map(row => row.renderRow().props.section),
    ['L2', 'L1', 'L1', 'channels', 'L1', 'direct_messages', 'direct_messages']);
  assert.equal(rows()[2].parentRowKey, group.key);
  assert.equal(rows()[2]['aria-setsize'], promoted.length);
  assert.equal(group.renderRow().props['aria-controls'], promoted.join(' '));
  assert.equal(rows().find(row => row.id === 'D2')['aria-setsize'], 1);
  assert.equal(model.binding('C1').sectionId, 'L1');
  assert.equal(model.binding('C2').sectionId, 'L2');
  assert.equal(model.binding('C7'), undefined);
  assert.equal(sidebar.props.rows.some(row => row === group), false);
});

test('collapses locally, restores rows as activity clears, and bypasses native edit mode', t => {
  const { rows, attention, model, adapter, sidebar, nativeCalls, state } = setup(t);
  const saved = model.serialize();
  attention().renderRow().props.onClick();
  assert.equal(attention().isCollapsed, true);
  assert.deepEqual(rows().filter(row => row.type === 'channel').map(row => row.id), ['D2']);
  sidebar.result.setChannelSectionCollapsed({ channelSectionId: attention().channelSection.id, isCollapsed: false });
  assert.equal(attention().isCollapsed, false);
  assert.deepEqual(nativeCalls, []);

  sidebar.props.isEditMode = true;
  adapter.refresh();
  assert.equal(rows(), sidebar.props.rows);
  sidebar.props.isEditMode = false;
  adapter.refresh();
  attention().renderRow().props.onClick();
  sidebar.props.unreadIds = sidebar.props.mentionIds = [];
  adapter.refresh();
  assert.equal(attention(), undefined);
  assert.equal(rows().find(row => row.id === 'C1').parentRowKey, 'sectionHeading-L1');
  assert.equal(rows().find(row => row.id === 'C7').parentRowKey, 'sectionHeading-slackmoji-unorganized');
  assert.equal(rows().find(row => row.id === 'D1').parentRowKey, 'sectionHeading-direct_messages');

  sidebar.props.unreadIds = ['C3'];
  adapter.refresh();
  assert.deepEqual(attention().channelIds, ['C3']);
  assert.equal(attention().isCollapsed, false);
  state.mutedChannels.C3 = { isMuted: true };
  adapter.refresh();
  assert.equal(attention(), undefined);
  assert.deepEqual(model.serialize(), saved);
  adapter.stop();
  assert.equal(rows(), sidebar.props.rows);
});

test('keeps the selected conversation in Needs Attention until selection moves away', t => {
  const { rows, attention, adapter, sidebar } = setup(t);
  const home = () => rows().find(row => row.key === 'sectionHeading-L1');
  sidebar.props.selectedItemId = 'C1';
  sidebar.props.unreadIds = [];
  sidebar.props.mentionIds = ['D1'];
  adapter.refresh();
  assert.deepEqual(attention().channelIds, ['C1', 'D1']);
  assert.equal(rows().find(row => row.id === 'C1').parentRowKey, attention().key);
  assert.deepEqual(home().channelIds, ['C3']);
  assert.deepEqual(home().menuChannelIds, ['C1', 'C3']);

  sidebar.props.selectedItemId = 'D1';
  sidebar.props.mentionIds = [];
  adapter.refresh();
  assert.deepEqual(attention().channelIds, ['D1']);
  assert.equal(rows().find(row => row.id === 'C1').parentRowKey, 'sectionHeading-L1');
  assert.deepEqual(home().channelIds, ['C1', 'C3']);

  sidebar.props.selectedItemId = 'C1';
  adapter.refresh();
  assert.equal(attention(), undefined);
  assert.equal(rows().find(row => row.id === 'D1').parentRowKey, 'sectionHeading-direct_messages');
});

test('uses the Unorganized heading for a pending channel while preserving its native menu', t => {
  const { rows, adapter, sidebar } = setup(t);
  sidebar.props.unreadIds = sidebar.props.mentionIds = [];
  adapter.refresh();
  sidebar.props.selectedItemId = 'C7';
  adapter.refresh();

  const inbox = rows().find(row => row['aria-label'] === 'Unorganized');
  const nativeHeading = rows().find(row => row.key === 'sectionHeading-channels');
  const channel = rows().find(row => row.id === 'C7');
  assert.deepEqual(inbox.channelIds, ['C7']);
  assert.equal(channel.parentRowKey, inbox.key);
  assert.equal(channel.renderRow().props.section, 'channels');
  assert.deepEqual(nativeHeading.channelIds, []);
  assert.deepEqual(nativeHeading.menuChannelIds, ['C7']);
  assert.deepEqual(sidebar.props.rows.find(row => row.key === nativeHeading.key).channelIds, ['C7']);
});

test('returns a natively filed unread channel below its section’s emoji groups', t => {
  const { rows, attention, adapter, model, sidebar, state } = setup(t);
  const open = sidebar.props.sidebarSections.L1;
  const template = sidebar.props.rows.find(row => row.id === 'C7');
  const home = sidebar.props.rows.find(row => row.key === 'sectionHeading-L1');
  open.channelsAssociatedOrdered.unshift('C7');
  home.channelIds.unshift('C7');
  sidebar.props.rows = sidebar.props.rows.filter(row => row.id !== 'C7');
  sidebar.props.rows.splice(2, 0, new template.constructor('C7', open.channelSection));
  state.channels.C7.name = 'a-first-without-an-emoji';
  model.assign('C1', 'L1', '🔧');
  adapter.refresh();
  assert.equal(attention().channelIds.includes('C7'), true);

  sidebar.props.unreadIds = sidebar.props.mentionIds = [];
  adapter.refresh();
  assert.equal(model.binding('C7'), undefined);
  assert.equal(rows().some(row => row['aria-label'] === 'Unorganized' && row.channelIds.includes('C7')), false);
  assert.deepEqual(rows().filter(row => row.type === 'channel' && row.parentRowKey === home.key).map(row => row.id), ['C1', 'C7', 'C3']);
});

test('sorts an aliased group DM alongside channels and shows hidden unread groups in Needs Attention', t => {
  const { rows, attention, model, adapter, sidebar } = setup(t);
  const open = sidebar.props.sidebarSections.L1;
  const template = sidebar.props.rows.find(row => row.id === 'C1');
  const heading = sidebar.props.rows.find(row => row.key === 'sectionHeading-L1');
  open.channelsAssociatedOrdered.push('C9');
  heading.channelIds.push('C9');
  sidebar.props.rows.splice(2, 0, new template.constructor('C9', open.channelSection));
  sidebar.props.unreadIds = sidebar.props.mentionIds = [];
  adapter.refresh();
  model.assign('C1', 'L1', '🔧');
  const prefs = { alias: 'Project group', emoji: '📌', hidden: false };
  model.setGroupDM('C9', prefs);
  model.reorder('L1', '📌', -1);
  adapter.refresh();

  const regular = () => rows().filter(row => row.type === 'channel' && row.parentRowKey === heading.key);
  assert.deepEqual(regular().map(row => row.id), ['C9', 'C1', 'C3']);
  assert.equal(regular()[0].getTypeaheadLabel(), prefs.alias);
  assert.equal(regular()[0].renderRow().props.section, 'L1');

  model.setGroupDM('C9', { ...prefs, hidden: true });
  adapter.refresh();
  assert.deepEqual(regular().map(row => row.id), ['C1', 'C3']);
  const renderedHeading = rows().find(row => row.key === heading.key);
  assert.equal(renderedHeading.channelIds.includes('C9'), false);
  assert.equal(renderedHeading.menuChannelIds.includes('C9'), true);
  sidebar.props.unreadIds = ['C9'];
  adapter.refresh();
  assert.deepEqual(attention().channelIds, ['C9']);
  assert.equal(rows().find(row => row.id === 'C9').getTypeaheadLabel(), prefs.alias);
  sidebar.props.selectedItemId = 'C9';
  sidebar.props.unreadIds = [];
  adapter.refresh();
  assert.deepEqual(attention().channelIds, ['C9']);
  sidebar.props.selectedItemId = 'C1';
  adapter.refresh();
  assert.equal(rows().some(row => row.id === 'C9'), false);

  open.channelsAssociatedOrdered = open.channelsAssociatedOrdered.filter(id => id !== 'C9');
  const dms = sidebar.props.sidebarSections.direct_messages;
  dms.channelsAssociatedOrdered.push('C9');
  sidebar.props.rows = sidebar.props.rows.filter(row => row.id !== 'C9');
  const directIndex = sidebar.props.rows.findIndex(row => row.key === 'sectionHeading-direct_messages');
  sidebar.props.rows.splice(directIndex + 1, 0, new template.constructor('C9', dms.channelSection));
  adapter.refresh();
  assert.equal(rows().some(row => row.id === 'C9'), false);
  assert.equal(model.unorganized().some(channel => channel.id === 'C9'), false);
  model.setGroupDM('C9', { ...prefs, hidden: false });
  adapter.refresh();
  assert.equal(rows().find(row => row.id === 'C9').parentRowKey, 'sectionHeading-direct_messages');
});

test('moves automatic assignments with the native thunk and defers in edit mode', async t => {
  const { adapter, nativeCalls, sidebar } = setup(t, undefined, name => {
    assert.equal(name, 'performMoveManyChannelsToSection');
    return args => (props, calls) => {
      calls.push(args);
      props.sidebarSections[args.channelSectionId].channelsAssociatedOrdered.push(...args.channelIds);
    };
  });
  sidebar.props.isEditMode = true;
  await assert.rejects(adapter.move('C7', 'L1', { automatic: true }), /sidebar changed/);
  assert.deepEqual(nativeCalls, []);
  sidebar.props.isEditMode = false;
  await adapter.move('C7', 'L1', { automatic: true });
  assert.deepEqual(nativeCalls, [{ channelIds: ['C7'], channelSectionId: 'L1', reason: 'slackmoji-auto-organize' }]);
  assert.equal(adapter.snapshot().channels.find(channel => channel.id === 'C7').sectionId, 'L1');
});

test('renders separate thread actions in a thread-only Needs Attention group', t => {
  const threads = ['1700000000.000001', '1700000000.000002'].map(ts => ({
    id: `slackmoji-thread-C1-${ts}`, ts, label: '#example', unread: true,
  }));
  const opened = [];
  const { attention, rows, sidebar, adapter } = setup(t, () => ({
    items: () => threads, open: thread => opened.push(thread), refresh() {}, stop() {},
  }));
  sidebar.props.unreadIds = sidebar.props.mentionIds = [];
  adapter.refresh();
  const heading = attention();
  assert.match(heading.renderRow().props.children, /❗ Needs Attention · 2/);
  assert.deepEqual(heading.channelIds, []);
  assert.equal(heading['aria-owns'], threads.map(thread => thread.id).join(' '));
  assert.equal(adapter.status().needsAttentionThreads, 2);
  rows().find(row => row.id === threads[1].id).renderRow().props.onClick();
  assert.deepEqual(opened, [threads[1]]);
  assert.equal(rows().find(row => row.id === 'C1').parentRowKey, 'sectionHeading-L1');
  adapter.collapseAll();
  assert.equal(attention().isCollapsed, true);
  assert.equal(rows().some(row => row.id === threads[0].id), false);
});
