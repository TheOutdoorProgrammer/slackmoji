export function createThreadAttention(store, onChange) {
  const threadKeyPattern = /^([CDG][A-Z0-9]+)-(\d{10,}\.\d{6})$/;
  let moduleCache, navigate, fetchTimestamps, retryDiscoveryAt = 0;
  let subscriptions, requestedSignal, fetching = false, retryAt = 0, stopped = false;
  let opened;

  function discover() {
    if ((navigate && fetchTimestamps) || Date.now() < retryDiscoveryAt) return;
    retryDiscoveryAt = Date.now() + 10000;
    const chunks = globalThis.rspackChunkGantryV2;
    if (!moduleCache && chunks?.push && chunks.push !== Array.prototype.push) {
      // Reuse Slack's thunks without depending on its minified module IDs.
      chunks.push([[`slackmoji-threads-${retryDiscoveryAt}`], {}, loader => { moduleCache = loader.c; }]);
    }
    for (const module of Object.values(moduleCache || {})) {
      try {
        for (const action of Object.values(module?.exports || {})) {
          if (typeof action !== 'function' || !action.isThunkCreator) continue;
          if (action.meta?.name === 'navigateToThread') navigate = action;
          if (action.meta?.name === 'getThreadTimestamps' &&
              action.description?.includes('subscriptions.thread.getTimestamps')) fetchTimestamps = action;
        }
      } catch { continue; }
      if (navigate && fetchTimestamps) break;
    }
  }

  function activeKey(state) {
    const tab = state.window?.main?.activeTab;
    const view = state.view?.[`v2::main::${tab}::secondary`];
    return view?.viewType === 'Thread' ? view.params?.threadId : undefined;
  }

  function items() {
    if (!navigate) return [];
    const state = store.getState();
    const active = activeKey(state);
    if (opened && opened.threadKey !== active && !opened.opening) opened = undefined;
    const candidates = new Map(subscriptions);
    if (!subscriptions) {
      for (const row of state.allThreads?.threads || []) {
        if (row.hasUnreads === true) candidates.set(row.threadKey, undefined);
      }
    }
    const keys = new Set(candidates.keys());
    if (opened) keys.add(opened.threadKey);
    const rows = [];
    for (const threadKey of keys) {
      const match = typeof threadKey === 'string' && threadKeyPattern.exec(threadKey);
      if (!match) continue;
      const [, channelId, ts] = match;
      const channel = state.channels?.[channelId];
      if (!channel || channel.is_archived || channel.isUnknown || channel.isNonExistent ||
          channel.is_member === false || state.mutedChannels?.[channelId]?.isMuted === true) continue;
      const subscription = state.threadSub?.[threadKey];
      const latest = candidates.get(threadKey);
      const unread = candidates.has(threadKey) && subscription?.subscribed !== false &&
        (!latest || Number(subscription?.lastRead || 0) < Number(latest));
      if (!unread && opened?.threadKey !== threadKey) continue;
      const user = channel.is_im && state.users?.[channel.user];
      const name = user?.profile?.display_name || user?.real_name || channel.name;
      const label = name ? `${channel.is_im || channel.is_mpim ? '' : '#'}${name}` : 'Direct message';
      rows.push({ id: `slackmoji-thread-${threadKey}`, threadKey, channelId, ts, label, unread,
        selected: active === threadKey });
    }
    return rows.sort((a, b) => Number(b.ts) - Number(a.ts) || a.id.localeCompare(b.id));
  }

  async function refresh() {
    if (stopped || fetching) return;
    try { discover(); } catch { return; }
    if (!fetchTimestamps || Date.now() < retryAt) return;
    const state = store.getState();
    const counts = state.unreadCounts;
    const signal = JSON.stringify([counts?.threadsLastUpdatedTimestamp, counts?.threadsUnreadCount,
      counts?.threadsMentionCount, state.allThreads?.totalUnreadReplies]);
    if (signal === requestedSignal) return;
    fetching = true;
    try {
      const found = new Map(), cursors = new Set();
      let cursor;
      do {
        if (stopped) return;
        const page = await store.dispatch(fetchTimestamps({ mode: 'unread_subscriptions', limit: 100, cursor }));
        if (!Array.isArray(page?.subscriptions)) throw new Error('Slack returned no thread subscriptions');
        for (const record of page.subscriptions) {
          if (Number(record.latest) > Number(record.last_read || 0)) {
            found.set(`${record.channel_id}-${record.timestamp}`, record.latest);
          }
        }
        cursor = page.response_metadata?.next_cursor;
        if (cursor && cursors.has(cursor)) throw new Error('Slack repeated a thread cursor');
        cursors.add(cursor);
      } while (cursor);
      if (stopped) return;
      subscriptions = found;
      requestedSignal = signal;
      onChange();
    } catch {
      retryAt = Date.now() + 30000;
    } finally {
      fetching = false;
    }
  }

  async function open(thread) {
    if (!navigate || stopped) return;
    const selection = { ...thread, opening: true };
    opened = selection;
    try { await store.dispatch(navigate({ channelId: thread.channelId, ts: thread.ts })); }
    catch { if (opened === selection) opened = undefined; }
    finally { selection.opening = false; if (!stopped) onChange(); }
  }

  return { refresh, items, open, keepsSidebarHere: channelId => opened && opened.channelId === channelId &&
    opened.threadKey === activeKey(store.getState()), stop: () => { stopped = true; } };
}
