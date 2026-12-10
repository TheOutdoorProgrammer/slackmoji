export function createAdapter(model, onChange, onFailure, createThreadAttention, findThunk = () => undefined) {
  const selector = '[role="tree"][aria-label="Channels and direct messages"]';
  const inboxID = 'slackmoji-unorganized';
  const attentionID = 'slackmoji-needs-attention';
  const localSectionIDs = new Set([attentionID, inboxID]);
  const collapsedLocalSections = new Set();
  let sidebar, store, originalRender, originalEnsureItemInView, unsubscribe, timer, observer, stopped = false;
  let workspaceId, moving = false, sampleChannel, moveAction;
  let attentionIDs = new Set(), threadAttention;
  const aliasedTreeItems = new Map();
  const propsOf = el => el?.[Object.keys(el).find(k => k.startsWith('__reactProps$'))];
  const fiberOf = el => el?.[Object.keys(el).find(k => k.startsWith('__reactFiber$'))];
  function discover() {
    let fiber = fiberOf(document.querySelector(selector));
    for (let depth = 0; fiber && depth < 45; depth++, fiber = fiber.return) {
      if (fiber.type?.name === 'ChannelSidebar' && fiber.stateNode?.props?.teamId === model.serialize().workspaceId) {
        sidebar = fiber.stateNode;
      }
      if (sidebar && fiber.memoizedProps?.store?.getState) { store = fiber.memoizedProps.store; break; }
    }
    if (!sidebar || !store || !Array.isArray(sidebar.props.rows)) throw new Error('Slack sidebar adapter unavailable.');
  }
  function sectionPlacement(nativeSections) {
    const placement = new Map();
    for (const s of nativeSections) for (const id of s.channelsAssociatedOrdered) {
      if (!placement.has(id) || s.channelSection.type === 'standard') placement.set(id, s.channelSection);
    }
    return placement;
  }
  const isChannel = (id, c) => /^[CG][A-Z0-9]+$/.test(id) &&
    c && !c.is_im && !c.is_mpim && !c.is_file && !c.is_record_channel;
  const isGroupDM = (id, c) => /^[CGD][A-Z0-9]+$/.test(id) && c?.is_mpim === true;
  function conversationName(id, conversation, state, row) {
    if (row?.getTypeaheadLabel) {
      try {
        // Slack supplies the name through a read-only selector callback.
        const name = row.getTypeaheadLabel.call({ id }, select => select(undefined, () => state));
        if (typeof name === 'string' && name) return name;
      } catch { /* Fall back if Slack changes the callback contract. */ }
    }
    return conversation.name || id;
  }
  function snapshot() {
    const state = store.getState(), sectionState = state.channelSections;
    const nativeSections = Object.values(sidebar.props.sidebarSections);
    const sections = nativeSections.map(s => ({
      id: s.channelSection.id, name: s.channelSection.name,
      custom: s.channelSection.type === 'standard', emoji: s.channelSection.emoji,
    }));
    const placement = sectionPlacement(nativeSections);
    const row = sidebar.props.rows.find(candidate => candidate.type === 'channel' && typeof candidate.getTypeaheadLabel === 'function');
    const channels = [];
    // Slack's immutable channel map keeps records on its prototype chain.
    for (const id in state.channels) {
      const c = state.channels[id];
      if (isGroupDM(id, c)) {
        channels.push({ id, groupDM: true, name: conversationName(id, c, state, row), member: c.is_member !== false,
          unknown: Boolean(c.isUnknown || c.isNonExistent), archived: c.is_archived === true,
          muted: state.mutedChannels?.[id]?.isMuted === true, sectionId: placement.get(id)?.id });
        continue;
      }
      if (!isChannel(id, c)) continue;
      channels.push({ id, name: c.name || id, member: typeof c.is_member === 'boolean' ? c.is_member : undefined,
        unknown: Boolean(c.isUnknown || c.isNonExistent), archived: c.is_archived === true,
        muted: state.mutedChannels?.[id]?.isMuted === true,
        sectionId: placement.get(id)?.id, private: Boolean(c.is_private) });
    }
    return { workspaceId: sidebar.props.teamId, hydrated: sectionState?.hasChannelSectionsBeenHydrated === true, channels, sections };
  }
  function attentionChannels(props) {
    if (props.teamId !== workspaceId) return [];
    const state = store.getState();
    const unread = Array.isArray(props.unreadIds) ? props.unreadIds : [];
    const mentions = Array.isArray(props.mentionIds) ? props.mentionIds : [];
    const candidates = new Set([...unread, ...mentions]);
    // Slack clears unread IDs while the conversation is still selected.
    if (attentionIDs.has(props.selectedItemId)) candidates.add(props.selectedItemId);
    const channels = [];
    for (const id of candidates) {
      if (!/^[CGD][A-Z0-9]+$/.test(id)) continue;
      const c = state.channels?.[id];
      const direct = c?.is_im === true || c?.is_mpim === true;
      const available = direct ? c.is_member !== false : isChannel(id, c) && c.is_member === true;
      if (!available || c.is_archived || c.isUnknown || c.isNonExistent || state.mutedChannels?.[id]?.isMuted === true) continue;
      const groupDM = isGroupDM(id, c);
      const displayed = groupDM && model.snapshot().channels.find(channel => channel.id === id);
      channels.push({ id, name: displayed ? model.name(displayed) : c.name || id, direct });
    }
    return channels.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
  }
  function setLocalSectionCollapsed(id, collapsed) {
    if (collapsed) collapsedLocalSections.add(id);
    else collapsedLocalSections.delete(id);
    refresh();
  }
  const copyRow = (row, changes) => Object.create(Object.getPrototypeOf(row), {
    ...Object.getOwnPropertyDescriptors(row),
    ...Object.fromEntries(Object.entries(changes).map(([key, value]) =>
      [key, { value, enumerable: true, writable: true, configurable: true }])),
  });
  function transform(props) {
    if (props.teamId !== workspaceId) {
      attentionIDs.clear();
      return props;
    }
    if (props.isEditMode || props.isChannelDraggingOverSidebar ||
        props.isChannelSectionDraggingOverSidebar || props.isEntityDraggingOverSidebar) return props;
    const nativeRows = new Map(props.rows.filter(r => r.type === 'channel').map(r => [r.id, r]));
    sampleChannel = nativeRows.values().next().value || sampleChannel;
    const template = props.rows.find(r => r.type === 'sectionHeading');
    const attention = template && sampleChannel ? attentionChannels(props) : [];
    const threads = template && sampleChannel ? threadAttention?.items() || [] : [];
    if (!attention.length && !threads.length) collapsedLocalSections.delete(attentionID);
    attentionIDs = new Set(attention.map(c => c.id));
    const localIDs = new Set(attentionIDs);
    const pending = template && sampleChannel ? model.unorganized().filter(c => !localIDs.has(c.id)) : [];
    pending.forEach(c => localIDs.add(c.id));
    const hiddenIDs = new Set(model.snapshot().channels.filter(c => c.groupDM && model.groupDM(c.id)?.hidden).map(c => c.id));
    const omitted = id => localIDs.has(id) || hiddenIDs.has(id);
    const affectedSections = new Set();
    const rows = props.rows.filter(r => {
      if (r.type !== 'channel' || !omitted(r.id)) return true;
      affectedSections.add(r.channelSection.id);
      return false;
    });
    const sectionIDs = new Set(rows.filter(r => r.type === 'channel').map(r => r.channelSection.id));
    for (const sectionId of sectionIDs) {
      const slots = [], channels = [];
      rows.forEach((r, i) => { if (r.type === 'channel' && r.channelSection.id === sectionId) { slots.push(i); channels.push(r); } });
      const hasOrder = model.order(sectionId).length > 0;
      if (!hasOrder && !affectedSections.has(sectionId)) continue;
      if (hasOrder) channels.sort((a, b) => model.compare(sectionId, a.id, b.id));
      slots.forEach((slot, i) => { rows[slot] = copyRow(channels[i], {
        index: i, sectionChannelIndex: i, 'aria-posinset': i + 1, 'aria-setsize': channels.length,
      }); });
    }
    function aliasRow(row) {
      const alias = model.groupDM(row.id)?.alias;
      return alias ? copyRow(row, { getTypeaheadLabel: () => alias }) : row;
    }
    rows.forEach((row, index) => { if (row.type === 'channel') rows[index] = aliasRow(row); });
    let sidebarSections = props.sidebarSections;
    if (localIDs.size || threads.length) {
      const nativeSections = Object.values(props.sidebarSections);
      const placement = sectionPlacement(nativeSections);
      const defaultChannels = nativeSections.find(s => s.channelSection.type === 'channels')?.channelSection;
      const defaultDMs = nativeSections.find(s => s.channelSection.type === 'direct_messages')?.channelSection;
      const element = sampleChannel.renderRow({ rowSectionPositioning: props.rowSectionPositioning });
      let insertAt = rows.findIndex(r => r.type === 'sectionHeading');
      sidebarSections = { ...sidebarSections };
      function insertLocalSection(id, name, emoji, icon, channels, threadRows = []) {
        const total = channels.length + threadRows.length;
        if (!total) return;
        const section = { id, name, emoji, type: 'standard', isClientLocal: true };
        const key = `sectionHeading-${id}`;
        const channelIds = channels.map(c => c.id);
        const isCollapsed = collapsedLocalSections.has(id);
        const heading = copyRow(template, {
          id: key, key, channelSection: section, channelIds, menuChannelIds: [], isCollapsed,
          'aria-label': name, 'aria-expanded': !isCollapsed,
          renderRow() {
            return { ...element, type: 'button', key: null, props: {
              type: 'button', className: 'slackmoji-local-section', 'aria-expanded': !isCollapsed,
              'aria-controls': this['aria-owns'] || undefined,
              onClick: () => setLocalSectionCollapsed(id, !isCollapsed),
              onContextMenu: e => { e.preventDefault(); e.stopPropagation(); },
              children: `${isCollapsed ? '▸' : '▾'} ${icon}${name} · ${total}`,
            } };
          },
        });
        const extra = [heading];
        if (!isCollapsed) channels.forEach((c, i) => {
          const native = nativeRows.get(c.id);
          const home = native?.channelSection || placement.get(c.id) || (c.direct ? defaultDMs : defaultChannels);
          extra.push(aliasRow(copyRow(native || sampleChannel, {
            id: c.id, key: c.id, parentRowKey: key,
            // Slack uses this section for the channel's native actions.
            channelSection: home || sampleChannel.channelSection,
            index: i, sectionChannelIndex: i, 'aria-posinset': i + 1, 'aria-setsize': total,
            ...(native ? {} : { pinnedIndex: undefined, isDropLanding: false, isHighlightedInAgentsTree: false }),
          })));
        });
        if (!isCollapsed) threadRows.forEach((thread, i) => {
          const time = new Date(Number(thread.ts) * 1000);
          const dateLabel = time.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
          const parent = model.snapshot().channels.find(c => c.id === thread.channelId && c.groupDM);
          const parentName = parent ? model.name(parent) : thread.label;
          const label = `Thread in ${parentName}, ${dateLabel}`;
          extra.push({
            id: thread.id, key: thread.id, type: 'pageLink', role: 'treeitem', height: sampleChannel.height,
            parentRowKey: key, 'aria-level': 2, 'aria-label': label,
            'aria-posinset': channels.length + i + 1, 'aria-setsize': total,
            getTypeaheadLabel: () => label,
            renderRow: () => ({ ...element, type: 'button', key: null, props: {
              type: 'button', className: 'slackmoji-thread-row', title: label,
              'aria-label': label, 'aria-current': thread.selected || undefined, 'data-unread': thread.unread,
              onClick: () => { void threadAttention.open(thread); },
              children: [
                { ...element, type: 'span', key: 'thread-icon', props: { 'aria-hidden': true, children: '↳' } },
                { ...element, type: 'span', key: 'thread-name', props: { className: 'slackmoji-thread-name', children: parentName } },
                { ...element, type: 'span', key: 'thread-time', props: { className: 'slackmoji-thread-time', children: dateLabel } },
              ],
            } }),
          });
        });
        rows.splice(insertAt, 0, ...extra);
        insertAt += extra.length;
        sidebarSections[id] = {
          ...nativeSections[0], channelSection: section, isCollapsed,
          channelsOrdered: channelIds, channelsAssociatedOrdered: channelIds,
        };
      }
      insertLocalSection(attentionID, 'Needs Attention', 'exclamation', '❗ ', attention, threads);
      insertLocalSection(inboxID, 'Unorganized', 'inbox_tray', '📥 ', pending);
      const topLevelCount = rows.filter(r => r['aria-level'] === 1).length;
      let position = 0;
      rows.forEach((r, i) => {
        if (r['aria-level'] === 1) rows[i] = copyRow(r, { 'aria-posinset': ++position, 'aria-setsize': topLevelCount });
      });
    }
    const rowPosition = { ...props.rowSectionPositioning.rowPosition };
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.type !== 'sectionHeading') continue;
      const members = [];
      for (let j = i + 1; j < rows.length && rows[j].type !== 'sectionHeading'; j++) {
        if (rows[j].type === 'channel' || rows[j].parentRowKey === r.key && rows[j].type === 'pageLink') members.push(rows[j]);
      }
      const headingProps = { 'aria-owns': members.map(c => c.key).join(' ') };
      // Slack can resolve a conversation to its old heading when scrolling.
      if (!localSectionIDs.has(r.channelSection.id) && r.channelIds?.some(omitted)) {
        headingProps.channelIds = r.channelIds.filter(id => !omitted(id));
      }
      rows[i] = copyRow(r, headingProps);
      rowPosition[r.key] = { isFirstInSection: true, isLastInSection: !members.length, position: members.length ? 'top-half' : 'middle' };
      members.forEach((c, n) => { rowPosition[c.key] = {
        isFirstInSection: false, isLastInSection: n === members.length - 1,
        position: n < members.length / 2 ? 'top-half' : 'bottom-half',
      }; });
    }
    return { ...props, rows, sidebarSections, rowSectionPositioning: { ...props.rowSectionPositioning, rowPosition },
      setChannelSectionCollapsed: args => localSectionIDs.has(args.channelSectionId)
        ? setLocalSectionCollapsed(args.channelSectionId, args.isCollapsed) : props.setChannelSectionCollapsed(args),
    };
  }
  function restoreTreeItem(item) {
    const { original, applied } = aliasedTreeItems.get(item);
    if (item.getAttribute('aria-label') === applied) {
      if (original === null) item.removeAttribute('aria-label');
      else item.setAttribute('aria-label', original);
    }
    aliasedTreeItems.delete(item);
  }
  function decorateAlias(row, alias) {
    const name = row.querySelector('.p-channel_sidebar__name:not([data-slackmoji-alias])');
    const replacement = row.querySelector('[data-slackmoji-alias]');
    const item = row.closest('[role="treeitem"]');
    if (!alias || !name) {
      name?.removeAttribute('data-slackmoji-original-name');
      replacement?.remove();
      if (aliasedTreeItems.has(item)) restoreTreeItem(item);
      return;
    }
    const label = replacement || document.createElement('span');
    if (!replacement) {
      label.className = name.className;
      label.setAttribute('data-slackmoji-alias', '');
      label.dir = 'auto';
      name.after(label);
    }
    if (label.textContent !== alias) label.textContent = alias;
    if (!name.hasAttribute('data-slackmoji-original-name')) name.setAttribute('data-slackmoji-original-name', '');
    if (item) {
      const current = item.getAttribute('aria-label');
      const previous = aliasedTreeItems.get(item);
      const original = previous && current === previous.applied ? previous.original : current;
      const nativeName = name.textContent;
      const applied = original && nativeName && original.includes(nativeName)
        ? original.replace(nativeName, () => alias) : original ? `${alias}, ${original}` : alias;
      if (current !== applied) item.setAttribute('aria-label', applied);
      aliasedTreeItems.set(item, { original, applied });
    }
  }
  function decorate() {
    for (const item of aliasedTreeItems.keys()) if (!item.isConnected) aliasedTreeItems.delete(item);
    for (const e of document.querySelectorAll('[data-qa-channel-sidebar-channel-id]')) {
      const id = e.getAttribute('data-qa-channel-sidebar-channel-id'), emoji = model.emoji(id);
      const groupDM = e.classList.contains('p-channel_sidebar__channel--mpim');
      const icon = e.querySelector('.p-channel_sidebar__channel_icon_prefix');
      const symbol = icon?.querySelector('[data-sidebar-channel-icon]')?.getAttribute('data-sidebar-channel-icon');
      const replacement = groupDM || ['channel', 'lock'].includes(symbol) ? emoji : '';
      if (icon && icon.getAttribute('data-slackmoji-emoji') !== replacement) {
        if (replacement) icon.setAttribute('data-slackmoji-emoji', replacement); else icon.removeAttribute('data-slackmoji-emoji');
      }
      decorateAlias(e, groupDM ? model.groupDM(id)?.alias : '');
    }
  }
  function refresh() {
    if (stopped) return;
    model.reconcile(snapshot());
    sidebar.forceUpdate();
    decorate(); onChange();
    if (sidebar.props.teamId === workspaceId) void threadAttention?.refresh();
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { try { refresh(); } catch { stop(); onFailure('Slack changed its sidebar. Overlay disabled safely.'); } }, 180);
  }
  async function waitFor(get, timeout = 5000) {
    const deadline = Date.now() + timeout;
    while (!stopped && Date.now() < deadline) {
      const value = get(); if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw new Error('Slack did not finish the section change. Try again.');
  }
  async function obtainMoveAction(channelID) {
    if (moveAction) return moveAction;
    if (attentionChannels(sidebar.props).some(c => c.id === channelID)) setLocalSectionCollapsed(attentionID, false);
    else if (model.unorganized().some(c => c.id === channelID)) setLocalSectionCollapsed(inboxID, false);
    else {
      const sectionId = snapshot().channels.find(c => c.id === channelID)?.sectionId;
      if (sectionId) sidebar.props.setChannelSectionCollapsed({ channelSectionId: sectionId, isCollapsed: false, reason: 'emoji-editor' });
    }
    await waitFor(() => sidebar.ChannelList?.ensureItemInView);
    sidebar.ChannelList.ensureItemInView(channelID);
    const channel = await waitFor(() => document.querySelector(`[data-qa-channel-sidebar-channel-id="${channelID}"]`));
    const rect = channel.getBoundingClientRect();
    channel.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: rect.x + 30, clientY: rect.y + 10 }));
    const menu = await waitFor(() => document.querySelector('[data-qa="channel_ctx_menu_move"]'));
    const handler = propsOf(menu.parentElement)?.onMouseEnter;
    if (typeof handler !== 'function') throw new Error('Slack move menu changed. Use its native Move channel menu.');
    handler({ currentTarget: menu.parentElement, target: menu, stopPropagation() {} });
    await waitFor(() => {
      for (const button of document.querySelectorAll('[role="menuitemradio"]')) {
        let fiber = fiberOf(button);
        for (let depth = 0; fiber && depth < 30; depth++, fiber = fiber.return) {
          if (typeof fiber.memoizedProps?.performMoveManyChannelsToSection === 'function') {
            moveAction = fiber.memoizedProps.performMoveManyChannelsToSection; return true;
          }
        }
      }
      return false;
    });
    return moveAction;
  }
  function closeMoveMenu() {
    let fiber = fiberOf(document.querySelector('[data-qa="channel_ctx_menu_move"]'));
    for (let depth = 0; fiber && depth < 35; depth++, fiber = fiber.return) {
      if (fiber.type?.name === 'Menu' && typeof fiber.memoizedProps?.onClose === 'function') {
        fiber.memoizedProps.onClose(); return;
      }
    }
  }
  function canAutoMove() {
    const props = sidebar.props;
    return !stopped && !moving && props.teamId === workspaceId && !(props.isEditMode ||
      props.isChannelDraggingOverSidebar || props.isChannelSectionDraggingOverSidebar || props.isEntityDraggingOverSidebar);
  }
  async function move(channelID, sectionID, { automatic = false } = {}) {
    if (moving) throw new Error('Wait for the current move to finish.');
    const snap = snapshot(), channel = snap.channels.find(c => c.id === channelID);
    if (stopped || !snap.hydrated || snap.workspaceId !== workspaceId || channel?.member !== true || channel.unknown || channel.archived ||
        !snap.sections.some(s => s.id === sectionID && s.custom)) throw new Error('Channel or section unavailable.');
    if (channel.sectionId === sectionID) return;
    if (automatic && (!canAutoMove() || channel.groupDM || model.binding(channelID) || snap.sections.some(s => s.id === channel.sectionId && s.custom))) {
      throw new Error('The sidebar changed before the automatic move.');
    }
    const native = findThunk('performMoveManyChannelsToSection');
    if (automatic && !native) throw new Error('Slack’s automatic section move is unavailable.');
    moving = true;
    try {
      const args = { channelIds: [channelID], channelSectionId: sectionID,
        reason: automatic ? 'slackmoji-auto-organize' : 'emoji-editor-select' };
      if (native) await store.dispatch(native(args));
      else await (await obtainMoveAction(channelID))(args);
      await waitFor(() => snapshot().channels.find(c => c.id === channelID)?.sectionId === sectionID, 10000);
    } finally { if (!native) closeMoveMenu(); moving = false; }
  }
  function collapseAll() {
    const sections = Object.values(sidebar.props.sidebarSections).filter(s => !s.isCollapsed);
    for (const section of sections) sidebar.props.setChannelSectionCollapsed({
      channelSectionId: section.channelSection.id, isCollapsed: true, reason: 'slackmoji-collapse-all',
    });
    if (attentionChannels(sidebar.props).length || threadAttention?.items().length) collapsedLocalSections.add(attentionID);
    collapsedLocalSections.add(inboxID);
    refresh();
    return sections.length;
  }
  function stop() {
    if (stopped) return;
    stopped = true; clearTimeout(timer); unsubscribe?.(); observer?.disconnect();
    threadAttention?.stop();
    if (originalEnsureItemInView) sidebar.ensureItemInView = originalEnsureItemInView;
    if (sidebar && originalRender) { sidebar.render = originalRender; sidebar.forceUpdate(); }
    document.querySelectorAll('[data-slackmoji-emoji]').forEach(e => e.removeAttribute('data-slackmoji-emoji'));
    document.querySelectorAll('[data-slackmoji-original-name]').forEach(e => e.removeAttribute('data-slackmoji-original-name'));
    document.querySelectorAll('[data-slackmoji-alias]').forEach(e => e.remove());
    for (const item of aliasedTreeItems.keys()) restoreTreeItem(item);
  }
  discover();
  workspaceId = sidebar.props.teamId;
  threadAttention = createThreadAttention?.(store, schedule, findThunk);
  if (threadAttention && typeof sidebar.ensureItemInView === 'function') {
    originalEnsureItemInView = sidebar.ensureItemInView;
    sidebar.ensureItemInView = function (id = this.props.selectedItemId) {
      // Native thread navigation also selects the parent channel.
      if (!threadAttention.keepsSidebarHere(id)) return originalEnsureItemInView.call(this, id);
    };
  }
  model.reconcile(snapshot());
  originalRender = sidebar.render;
  sidebar.render = function () {
    const originalProps = this.props;
    try { this.props = transform(originalProps); }
    catch {
      this.props = originalProps;
      queueMicrotask(() => { stop(); onFailure('Slack sidebar format changed. Overlay disabled safely.'); });
    }
    try { return originalRender.call(this); }
    finally { this.props = originalProps; }
  };
  unsubscribe = store.subscribe(schedule);
  observer = new MutationObserver(decorate);
  observer.observe(document.querySelector(selector), { subtree: true, childList: true });
  refresh();
  return { refresh, move, canAutoMove, collapseAll, stop, snapshot, healthy: () => !stopped && document.querySelector(selector)?.isConnected,
    status: () => {
      const needsAttentionThreads = stopped ? 0 : threadAttention?.items().length || 0;
      const saved = model.serialize();
      const groupDMs = Object.values(saved.groupDMs);
      return { active: !stopped, channels: model.snapshot().channels.filter(c => c.member && !c.groupDM).length,
        assigned: Object.keys(saved.bindings).length, unorganized: model.unorganized().length,
        groupDMsWithPreferences: groupDMs.length, hiddenGroupDMs: groupDMs.filter(group => group.hidden).length,
        needsAttention: stopped ? 0 : attentionChannels(sidebar.props).length + needsAttentionThreads, needsAttentionThreads };
    } };
}
