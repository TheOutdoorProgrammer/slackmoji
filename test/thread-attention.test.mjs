import test from 'node:test';
import assert from 'node:assert/strict';
import { createThreadAttention } from '../thread-attention.mjs';
import { createSlackThunkFinder } from '../slack-actions.mjs';

const firstTs = '1700000000.000001';
const secondTs = '1700000001.000001';
const latest = '1700000010.000001';
const makeSubscription = (channel_id, timestamp) => ({ channel_id, timestamp, latest, last_read: timestamp });

function setup(t) {
  const actions = [];
  const state = {
    channels: { C1: { name: 'example' }, C2: { name: 'muted' } },
    mutedChannels: { C2: { isMuted: true } },
    unreadCounts: { threadsUnreadCount: 2 },
    allThreads: { threads: [{ threadKey: `C1-${firstTs}`, hasUnreads: true }] },
    threadSub: {}, window: { main: { activeTab: 'home' } }, view: {},
  };
  const viewKey = 'v2::main::home::secondary';
  const store = {
    getState: () => state,
    dispatch({ name, args }) {
      actions.push({ name, args });
      if (name === 'navigateToThread') {
        state.view[viewKey] = { viewType: 'Thread', params: { threadId: `${args.channelId}-${args.ts}` } };
        return;
      }
      if (!state.unreadCounts.threadsUnreadCount) return { subscriptions: [] };
      if (!args.cursor) return {
        subscriptions: [makeSubscription('C1', firstTs), makeSubscription('C2', firstTs)],
        response_metadata: { next_cursor: 'next' },
      };
      return { subscriptions: [makeSubscription('C1', secondTs), makeSubscription('C1', firstTs)] };
    },
  };
  const thunk = name => Object.assign(args => ({ name, args }), { meta: { name }, isThunkCreator: true });
  const nativeActions = {
    navigateToThread: thunk('navigateToThread'),
    getThreadTimestamps: Object.assign(thunk('getThreadTimestamps'), { description: 'Calls subscriptions.thread.getTimestamps' }),
  };
  const browser = { rspackChunkGantryV2: { push: ([, , runtime]) => runtime({ c: { actions: { exports: nativeActions } } }) } };
  const factory = new Function('globalThis', `return (${createThreadAttention.toString()})`)(browser);
  const finder = new Function('globalThis', `return (${createSlackThunkFinder.toString()})`)(browser);
  const attention = factory(store, () => {}, finder());
  t.after(attention.stop);
  return { attention, state, actions, viewKey };
}

test('loads every unread metadata page, deduplicates threads, and opens an exact thread', async t => {
  const { attention, state, actions, viewKey } = setup(t);
  await attention.refresh();
  assert.deepEqual(actions.map(({ args }) => [args.mode, args.cursor]), [
    ['unread_subscriptions', undefined], ['unread_subscriptions', 'next'],
  ]);
  const rows = attention.items();
  assert.deepEqual(rows.map(row => row.threadKey), [`C1-${secondTs}`, `C1-${firstTs}`]);
  await attention.open(rows[0]);
  assert.deepEqual(actions.at(-1), { name: 'navigateToThread', args: { channelId: 'C1', ts: secondTs } });
  assert.equal(attention.keepsSidebarHere('C1'), true);

  state.unreadCounts.threadsUnreadCount = 0;
  await attention.refresh();
  assert.deepEqual(attention.items().map(row => [row.threadKey, row.unread, row.selected]), [[`C1-${secondTs}`, false, true]]);
  delete state.view[viewKey];
  assert.deepEqual(attention.items(), []);
});
