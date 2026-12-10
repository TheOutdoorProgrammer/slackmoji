export function createModel(seed, saved) {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const idOK = (id) => /^[CG][A-Z0-9]+$/.test(id);
  const groupIdOK = (id) => /^[CGD][A-Z0-9]+$/.test(id);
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
  if (!Object.hasOwn(state, 'groupDMs')) state.groupDMs = {};
  let snapshot = { channels: [], sections: [] };
  let customSections = new Set();
  let revision = 0;
  const seedByID = new Map(seed.sections.flatMap(section =>
    section.channels.map(channel => [channel.id, { ...channel, section: section.name }])));
  const validEmoji = (emoji) => {
    if (typeof emoji !== 'string' || emoji.length > 32) return false;
    const segments = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(emoji)];
    return segments.length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(emoji);
  };
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const validGroupDM = value => record(value) && typeof value.alias === 'string' &&
    value.alias.length <= 80 && !/[\r\n]/.test(value.alias) && typeof value.hidden === 'boolean' &&
    (value.emoji === '' || validEmoji(value.emoji));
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
      ![state.seen, state.departed, state.autoHandled].every(values => Object.entries(values).every(([id, value]) => idOK(id) && typeof value === 'boolean')) ||
      !record(state.groupDMs) || !Object.entries(state.groupDMs).every(([id, value]) => groupIdOK(id) && validGroupDM(value))) {
    throw new Error('Saved emoji configuration is malformed. Keep an export before repairing it.');
  }
  state.autoRules = validateAutoRules(state.autoRules);
  if (!record(state.autoPending)) throw new Error('Saved auto-organization queue is malformed.');
  for (const [id, pending] of Object.entries(state.autoPending)) {
    if (!idOK(id)) throw new Error('Saved auto-organization queue is malformed.');
    if (pending !== true) state.autoPending[id] = validateAutoRule(pending);
  }
  for (const [id, { alias, emoji, hidden }] of Object.entries(state.groupDMs)) {
    if (alias || emoji || hidden) state.groupDMs[id] = { alias, emoji, hidden };
    else delete state.groupDMs[id];
  }
  const emoji = id => state.groupDMs[id]?.emoji ?? state.bindings[id]?.emoji ?? '';
  const name = channel => state.groupDMs[channel.id]?.alias || channel.name || seedByID.get(channel.id)?.name || channel.id;
  function rememberEmoji(sectionId, value) {
    const order = state.orders[sectionId];
    if (value && order && !order.includes(value)) order.push(value);
  }
  function reconcile(next) {
    if (!next.hydrated || next.workspaceId !== seed.workspaceId) return false;
    snapshot = next;
    const before = JSON.stringify(state);
    const initial = !state.initialized;
    customSections = new Set();
    for (const section of next.sections) {
      if (section.custom) customSections.add(section.id);
      if (!state.orders[section.id]) {
        state.orders[section.id] = [...(seed.sections.find(s => s.name === section.name)?.emojiOrder || [])];
      }
    }
    for (const channel of next.channels) {
      if (channel.groupDM) {
        if (!groupIdOK(channel.id) || channel.unknown || channel.member === undefined) continue;
        if (channel.member === false) {
          delete state.groupDMs[channel.id];
          continue;
        }
        const prefs = state.groupDMs[channel.id];
        if (customSections.has(channel.sectionId)) rememberEmoji(channel.sectionId, prefs?.emoji);
        continue;
      }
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
      }
      if (section?.custom) rememberEmoji(section.id, state.bindings[channel.id]?.emoji);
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
    if (!channel || channel.groupDM || !customSections.has(sectionId)) {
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
    rememberEmoji(sectionId, emoji);
    revision++;
  }
  function setGroupDM(id, { alias, emoji, hidden }) {
    const channel = snapshot.channels.find(c => c.id === id && c.groupDM && c.member === true && !c.unknown && !c.archived);
    if (!channel) throw new Error('The group DM is no longer available.');
    const prefs = { alias: typeof alias === 'string' ? alias.trim() : alias, emoji, hidden };
    if (!validGroupDM(prefs)) throw new Error('Choose one emoji and a local name up to 80 characters.');
    if (prefs.alias || prefs.emoji || prefs.hidden) state.groupDMs[id] = prefs;
    else delete state.groupDMs[id];
    if (customSections.has(channel.sectionId)) rememberEmoji(channel.sectionId, emoji);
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
  const eligibleChannel = c => c.member === true && !c.groupDM && !c.unknown && !c.archived && !state.ignored.includes(c.id);
  const byName = (a, b) => name(a).localeCompare(name(b));
  function unorganized() {
    return snapshot.channels.filter(c => eligibleChannel(c) && !customSections.has(c.sectionId)).sort(byName);
  }
  function autoCandidates(pendingOnly = false) {
    if (pendingOnly && !Object.keys(state.autoPending).length) return [];
    return snapshot.channels.filter(channel => {
      if (!eligibleChannel(channel) || state.bindings[channel.id] || state.autoHandled[channel.id]) return false;
      const intent = state.autoPending[channel.id];
      if (pendingOnly && !intent) return false;
      // An acknowledged move can need its local emoji recorded after a reload.
      return !customSections.has(channel.sectionId) || pendingOnly && intent?.sectionId === channel.sectionId;
    }).sort(byName);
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
      const value = emoji(id);
      if (!value) return order.length + 1;
      const index = order.indexOf(value);
      return index < 0 ? order.length : index;
    };
    const channelA = snapshot.channels.find(c => c.id === a), channelB = snapshot.channels.find(c => c.id === b);
    return rank(a) - rank(b) || Number(channelA?.muted === true) - Number(channelB?.muted === true) ||
      name(channelA || { id: a }).localeCompare(name(channelB || { id: b }), 'en', { sensitivity: 'base' }) || a.localeCompare(b);
  }
  return {
    reconcile, assign, reorder, compare, unorganized, validEmoji, emoji, name, setGroupDM, autoCandidates, setAutoRules, setAutoMove,
    groupDM: id => state.groupDMs[id],
    autoRules: () => clone(state.autoRules), autoMove: id => clone(state.autoPending[id] ?? null),
    binding: id => state.bindings[id], order: id => [...(state.orders[id] || [])],
    snapshot: () => snapshot, serialize: () => clone(state), revision: () => revision,
  };
}
