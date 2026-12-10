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
  // Existing v1 settings predate auto-organization.
  if (!Object.hasOwn(state, 'autoRules')) state.autoRules = [];
  if (!Object.hasOwn(state, 'autoPending')) state.autoPending = {};
  if (!Object.hasOwn(state, 'autoHandled')) state.autoHandled = {};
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
  function validateAutoRule(rule) {
    if (!record(rule) || typeof rule.pattern !== 'string' || !rule.pattern.trim() || rule.pattern.length > 200) {
      throw new Error('Enter a regular expression up to 200 characters.');
    }
    try { new RegExp(rule.pattern, 'u'); }
    catch { throw new Error('Enter a valid regular expression.'); }
    if (typeof rule.sectionId !== 'string' || !/^L[A-Z0-9]+$/.test(rule.sectionId)) throw new Error('Choose a Slack section.');
    if (rule.emoji !== '' && !validEmoji(rule.emoji)) throw new Error('Choose one emoji, or leave it blank.');
    return { pattern: rule.pattern, sectionId: rule.sectionId, emoji: rule.emoji };
  }
  function validateAutoRules(rules) {
    if (!Array.isArray(rules) || rules.length > 50) throw new Error('You can save up to 50 rules.');
    return rules.map(validateAutoRule);
  }
  if (![state.bindings, state.orders, state.seen, state.departed, state.autoHandled].every(record) ||
      typeof state.initialized !== 'boolean' || !state.ignored.every(idOK) ||
      !Object.entries(state.bindings).every(([id, b]) => idOK(id) && record(b) &&
        typeof b.sectionId === 'string' && /^L[A-Z0-9]+$/.test(b.sectionId) && (b.emoji === '' || validEmoji(b.emoji)) &&
        (b.automatic === undefined || b.automatic === true)) ||
      !Object.entries(state.orders).every(([id, order]) => /^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(id) &&
        !['constructor', 'prototype'].includes(id) && Array.isArray(order) &&
        order.every(validEmoji) && new Set(order).size === order.length) ||
      ![state.seen, state.departed, state.autoHandled].every(values => Object.entries(values).every(([id, value]) => idOK(id) && typeof value === 'boolean'))) {
    throw new Error('Saved emoji configuration is malformed. Keep an export before repairing it.');
  }
  state.autoRules = validateAutoRules(state.autoRules);
  if (!record(state.autoPending)) throw new Error('Saved auto-organization queue is malformed.');
  for (const [id, pending] of Object.entries(state.autoPending)) {
    if (!idOK(id)) throw new Error('Saved auto-organization queue is malformed.');
    if (pending !== true) state.autoPending[id] = validateAutoRule(pending);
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
          delete state.autoPending[channel.id];
          delete state.autoHandled[channel.id];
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
      } else if (old?.automatic && section && !section.custom) {
        // Slack's native Undo returns the channel to its default section.
        delete state.bindings[channel.id];
      } else if (old && channel.sectionId && section?.custom && old.sectionId !== channel.sectionId) {
        old.sectionId = channel.sectionId;
        if (old.emoji && !state.orders[section.id].includes(old.emoji)) state.orders[section.id].push(old.emoji);
      }
      if (!initial && state.seen[channel.id] !== true && state.autoRules.length && !old &&
          !section?.custom && !channel.archived && !state.ignored.includes(channel.id)) state.autoPending[channel.id] = true;
      if (section?.custom && state.autoPending[channel.id]?.sectionId !== section.id) delete state.autoPending[channel.id];
      state.seen[channel.id] = true;
    }
    state.initialized = true;
    const changed = before !== JSON.stringify(state);
    if (changed) revision++;
    return changed;
  }
  function assign(id, sectionId, emoji, automatic = false) {
    const channel = snapshot.channels.find(c => c.id === id && c.member === true);
    if (!channel || !snapshot.sections.some(s => s.id === sectionId && s.custom)) {
      throw new Error('The channel or section is no longer available.');
    }
    if (emoji !== '' && !validEmoji(emoji)) throw new Error('Choose one emoji.');
    state.bindings[id] = { sectionId, emoji };
    if (automatic) {
      state.bindings[id].automatic = true;
      state.autoHandled[id] = true;
    }
    delete state.departed[id];
    delete state.autoPending[id];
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
  function autoCandidates(pendingOnly = false) {
    if (pendingOnly && !Object.keys(state.autoPending).length) return [];
    const custom = new Set(snapshot.sections.filter(section => section.custom).map(section => section.id));
    return unorganized().filter(channel => {
      if (state.autoHandled[channel.id]) return false;
      const intent = state.autoPending[channel.id];
      if (pendingOnly && !intent) return false;
      return !custom.has(channel.sectionId) || pendingOnly && intent?.sectionId === channel.sectionId;
    });
  }
  function setAutoRules(rules) {
    state.autoRules = validateAutoRules(rules);
    revision++;
  }
  function setAutoMove(id, intent) {
    if (intent) state.autoPending[id] = { ...intent };
    else if (Object.hasOwn(state.autoPending, id)) delete state.autoPending[id];
    else return;
    revision++;
  }
  function compare(sectionId, a, b) {
    const order = state.orders[sectionId] || [];
    const rank = id => {
      const index = order.indexOf(state.bindings[id]?.emoji);
      return index < 0 ? order.length : index;
    };
    const channelA = snapshot.channels.find(c => c.id === a), channelB = snapshot.channels.find(c => c.id === b);
    const name = (id, channel) => channel?.name || seedByID.get(id)?.name || id;
    return rank(a) - rank(b) || Number(channelA?.muted === true) - Number(channelB?.muted === true) ||
      name(a, channelA).localeCompare(name(b, channelB), 'en', { sensitivity: 'base' }) || a.localeCompare(b);
  }
  return {
    reconcile, assign, reorder, compare, unorganized, validEmoji, autoCandidates, setAutoRules, setAutoMove,
    autoRules: () => clone(state.autoRules), autoMove: id => clone(state.autoPending[id] ?? null),
    binding: id => state.bindings[id], order: id => [...(state.orders[id] || [])],
    snapshot: () => snapshot, serialize: () => clone(state), revision: () => revision,
  };
}
