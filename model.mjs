export function createModel(seed, saved) {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const idOK = (id) => /^[CG][A-Z0-9]+$/.test(id);
  const state = saved ? clone(saved) : {
    version: 1, workspaceId: seed.workspaceId, initialized: false,
    bindings: {}, orders: {}, seen: {}, departed: {}, ignored: seed.ignored || [],
  };
  if (state.version !== 1 || state.workspaceId !== seed.workspaceId ||
      !state.bindings || !state.orders || !state.seen || !state.departed || !Array.isArray(state.ignored)) {
    throw new Error('Saved emoji configuration is incompatible. Export it before resetting.');
  }
  let snapshot = { channels: [], sections: [] };
  let revision = 0;
  const seedByID = new Map(seed.sections.flatMap(section =>
    section.channels.map(channel => [channel.id, { ...channel, section: section.name }])));
  const validEmoji = (emoji) => {
    if (typeof emoji !== 'string' || emoji.length > 32) return false;
    const segments = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(emoji)];
    return segments.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(emoji);
  };
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  if (![state.bindings, state.orders, state.seen, state.departed].every(record) ||
      typeof state.initialized !== 'boolean' || !state.ignored.every(idOK) ||
      !Object.entries(state.bindings).every(([id, b]) => idOK(id) && record(b) &&
        typeof b.sectionId === 'string' && /^L[A-Z0-9]+$/.test(b.sectionId) && (b.emoji === '' || validEmoji(b.emoji))) ||
      !Object.entries(state.orders).every(([id, order]) => /^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(id) &&
        !['constructor', 'prototype'].includes(id) && Array.isArray(order) &&
        order.every(validEmoji) && new Set(order).size === order.length) ||
      ![state.seen, state.departed].every(values => Object.entries(values).every(([id, value]) => idOK(id) && typeof value === 'boolean'))) {
    throw new Error('Saved emoji configuration is malformed. Keep an export before repairing it.');
  }
  function reconcile(next) {
    if (!next.hydrated || next.workspaceId !== seed.workspaceId) return false;
    snapshot = next;
    const before = JSON.stringify(state);
    const initial = !state.initialized;
    for (const section of next.sections) {
      if (!state.orders[section.id]) {
        state.orders[section.id] = [...(seed.sections.find(s => s.name === section.name)?.emojiOrder || [])];
      }
    }
    for (const channel of next.channels) {
      if (!idOK(channel.id) || channel.unknown || channel.member === undefined) continue;
      if (channel.member === false) {
        // A missing row is not evidence that the user left the channel.
        if (state.seen[channel.id] === true) {
          delete state.bindings[channel.id];
          state.departed[channel.id] = true;
        }
        state.seen[channel.id] = false;
        continue;
      }
      const old = state.bindings[channel.id];
      const proposed = seedByID.get(channel.id);
      const section = next.sections.find(s => s.id === channel.sectionId);
      if (initial && !state.departed[channel.id] && !old && section?.custom) {
        state.bindings[channel.id] = {
          sectionId: section.id, emoji: proposed?.emoji || '',
        };
      } else if (old && channel.sectionId && section?.custom && old.sectionId !== channel.sectionId) {
        old.sectionId = channel.sectionId;
        if (old.emoji && !state.orders[section.id].includes(old.emoji)) state.orders[section.id].push(old.emoji);
      }
      state.seen[channel.id] = true;
    }
    state.initialized = true;
    const changed = before !== JSON.stringify(state);
    if (changed) revision++;
    return changed;
  }
  function assign(id, sectionId, emoji) {
    const channel = snapshot.channels.find(c => c.id === id && c.member === true);
    if (!channel || !snapshot.sections.some(s => s.id === sectionId && s.custom)) {
      throw new Error('The channel or section is no longer available.');
    }
    if (emoji !== '' && !validEmoji(emoji)) throw new Error('Choose one emoji.');
    state.bindings[id] = { sectionId, emoji };
    delete state.departed[id];
    if (!state.orders[sectionId]) state.orders[sectionId] = [];
    if (emoji && !state.orders[sectionId].includes(emoji)) state.orders[sectionId].push(emoji);
    revision++;
  }
  function reorder(sectionId, emoji, direction) {
    const order = state.orders[sectionId];
    if (!order || ![-1, 1].includes(direction)) return;
    const index = order.indexOf(emoji), target = index + direction;
    if (index < 0 || target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    revision++;
  }
  function unorganized() {
    return snapshot.channels.filter(c => c.member === true && !c.unknown && !c.archived &&
      !state.bindings[c.id] && !state.ignored.includes(c.id)).sort((a, b) => a.name.localeCompare(b.name));
  }
  function notificationMode({ muted, desktop, defaultDesktop }) {
    if (muted === true) return 'muted';
    return (desktop ?? defaultDesktop) === 'mentions_dms' ? 'mentions' : 'all';
  }
  function notificationRank(channel) {
    if (channel?.muted === true || channel?.notificationMode === 'muted') return 2;
    return channel?.notificationMode === 'mentions' ? 1 : 0;
  }
  function compare(sectionId, a, b) {
    const order = state.orders[sectionId] || [];
    const rank = id => {
      const index = order.indexOf(state.bindings[id]?.emoji);
      return index < 0 ? order.length : index;
    };
    const channelA = snapshot.channels.find(c => c.id === a), channelB = snapshot.channels.find(c => c.id === b);
    const name = (id, channel) => channel?.name || seedByID.get(id)?.name || id;
    return rank(a) - rank(b) || notificationRank(channelA) - notificationRank(channelB) ||
      name(a, channelA).localeCompare(name(b, channelB), 'en', { sensitivity: 'base' }) || a.localeCompare(b);
  }
  return {
    reconcile, assign, reorder, compare, unorganized, validEmoji, notificationMode,
    binding: id => state.bindings[id], order: id => [...(state.orders[id] || [])],
    snapshot: () => snapshot, serialize: () => clone(state), revision: () => revision,
  };
}
