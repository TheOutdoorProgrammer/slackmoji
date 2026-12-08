export function createAdapter(model, onChange, onFailure) {
  const selector = '[role="tree"][aria-label="Channels and direct messages"]';
  const inboxID = 'slackmoji-unorganized';
  let sidebar, store, originalRender, unsubscribe, timer, observer, stopped = false;
  let inboxCollapsed = false, moving = false, sampleChannel, moveAction;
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
  function snapshot() {
    const state = store.getState(), sectionState = state.channelSections;
    const notificationPrefs = state.prefs?.user?.all_notifications_prefs;
    const workspaceId = sidebar.props.teamId;
    const nativeSections = Object.values(sidebar.props.sidebarSections);
    const sections = nativeSections.map(s => ({
      id: s.channelSection.id, name: s.channelSection.name,
      custom: s.channelSection.type === 'standard', emoji: s.channelSection.emoji,
    }));
    const placement = new Map();
    for (const s of nativeSections) for (const id of s.channelsAssociatedOrdered) {
      if (!placement.has(id) || s.channelSection.type === 'standard') placement.set(id, s.channelSection.id);
    }
    const channels = [];
    // Slack's immutable channel map keeps records on its prototype chain.
    for (const id in state.channels) {
      if (!/^[CG][A-Z0-9]+$/.test(id)) continue;
      const c = state.channels[id];
      if (!c || c.is_im || c.is_mpim || c.is_file || c.is_record_channel) continue;
      const muted = state.mutedChannels?.[id]?.isMuted === true;
      channels.push({ id, name: c.name || id, member: typeof c.is_member === 'boolean' ? c.is_member : undefined,
        unknown: Boolean(c.isUnknown || c.isNonExistent), archived: c.is_archived === true,
        muted, notificationMode: model.notificationMode({ muted,
          desktop: notificationPrefs?.channels?.[id]?.desktop,
          defaultDesktop: notificationPrefs?.global?.global_desktop }),
        sectionId: placement.get(id), private: Boolean(c.is_private) });
    }
    return { workspaceId, hydrated: sectionState?.hasChannelSectionsBeenHydrated === true, channels, sections };
  }
  const copyRow = (row, changes) => Object.create(Object.getPrototypeOf(row), {
    ...Object.getOwnPropertyDescriptors(row),
    ...Object.fromEntries(Object.entries(changes).map(([key, value]) =>
      [key, { value, enumerable: true, writable: true, configurable: true }])),
  });
  function transform(props) {
    if (props.isEditMode || props.isChannelDraggingOverSidebar || props.isChannelSectionDraggingOverSidebar) return props;
    const pending = model.unorganized(), pendingIDs = new Set(pending.map(c => c.id));
    sampleChannel = props.rows.find(r => r.type === 'channel') || sampleChannel;
    let rows = props.rows.filter(r => !(r.type === 'channel' && pendingIDs.has(r.id)));
    const sectionIDs = new Set(rows.filter(r => r.type === 'channel').map(r => r.channelSection.id));
    for (const sectionId of sectionIDs) {
      const slots = [], channels = [];
      rows.forEach((r, i) => { if (r.type === 'channel' && r.channelSection.id === sectionId) { slots.push(i); channels.push(r); } });
      if (!model.order(sectionId).length) continue;
      channels.sort((a, b) => model.compare(sectionId, a.id, b.id));
      slots.forEach((slot, i) => { rows[slot] = copyRow(channels[i], {
        index: i, sectionChannelIndex: i, 'aria-posinset': i + 1, 'aria-setsize': channels.length,
      }); });
    }
    let sidebarSections = props.sidebarSections;
    if (pending.length && sampleChannel) {
      const template = props.rows.find(r => r.type === 'sectionHeading');
      if (!template) throw new Error('Slack section shape changed.');
      const section = { id: inboxID, name: 'Unorganized', emoji: 'inbox_tray', type: 'standard', isClientLocal: true };
      const element = sampleChannel.renderRow({ rowSectionPositioning: props.rowSectionPositioning });
      const heading = copyRow(template, {
        id: `sectionHeading-${inboxID}`, key: `sectionHeading-${inboxID}`, channelSection: section,
        channelIds: pending.map(c => c.id), menuChannelIds: [], isCollapsed: inboxCollapsed,
        'aria-label': 'Unorganized', 'aria-expanded': !inboxCollapsed,
        renderRow() {
          return { ...element, type: 'button', key: null, props: {
            type: 'button', className: 'slackmoji-inbox', 'aria-expanded': !inboxCollapsed,
            onClick: () => { inboxCollapsed = !inboxCollapsed; refresh(); },
            onContextMenu: e => { e.preventDefault(); e.stopPropagation(); },
            children: `${inboxCollapsed ? '▸' : '▾'} 📥 Unorganized · ${pending.length}`,
          } };
        },
      });
      const extra = [heading];
      if (!inboxCollapsed) pending.forEach((c, i) => {
        const native = props.sidebarSections[c.sectionId]?.channelSection || sampleChannel.channelSection;
        extra.push(copyRow(sampleChannel, {
          id: c.id, key: c.id, channelSection: native, parentRowKey: heading.key,
          index: i, sectionChannelIndex: i, 'aria-posinset': i + 1, 'aria-setsize': pending.length,
        }));
      });
      rows.splice(rows.findIndex(r => r.type === 'sectionHeading'), 0, ...extra);
      sidebarSections = { ...sidebarSections, [inboxID]: {
        ...Object.values(sidebarSections)[0], channelSection: section, isCollapsed: inboxCollapsed,
        channelsOrdered: pending.map(c => c.id), channelsAssociatedOrdered: pending.map(c => c.id),
      } };
    }
    const rowPosition = { ...props.rowSectionPositioning.rowPosition };
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r.type !== 'sectionHeading') continue;
      const members = [];
      for (let j = i + 1; j < rows.length && rows[j].type !== 'sectionHeading'; j++) {
        if (rows[j].type === 'channel') members.push(rows[j]);
      }
      rows[i] = copyRow(r, { 'aria-owns': members.map(c => c.key).join(' ') });
      rowPosition[r.key] = { isFirstInSection: true, isLastInSection: !members.length, position: members.length ? 'top-half' : 'middle' };
      members.forEach((c, n) => { rowPosition[c.key] = {
        isFirstInSection: false, isLastInSection: n === members.length - 1,
        position: n < members.length / 2 ? 'top-half' : 'bottom-half',
      }; });
    }
    return { ...props, rows, sidebarSections, rowSectionPositioning: { ...props.rowSectionPositioning, rowPosition },
      setChannelSectionCollapsed: args => args.channelSectionId === inboxID
        ? (inboxCollapsed = args.isCollapsed, refresh()) : props.setChannelSectionCollapsed(args),
    };
  }
  function clearMentions(e) {
    if (e.hasAttribute('data-slackmoji-mentions')) {
      e.removeAttribute('data-slackmoji-mentions');
      if (e.getAttribute('data-qa-channel-sidebar-channel-is-muted') !== 'true') {
        e.classList.remove('p-channel_sidebar__channel--muted');
      }
    }
    e.querySelector('.slackmoji-mentions-bell')?.remove();
  }
  function mentionsBadge() {
    const badge = document.createElement('span');
    badge.className = 'slackmoji-mentions-bell';
    badge.setAttribute('role', 'img'); badge.setAttribute('aria-label', 'Just mentions');
    badge.title = 'Just mentions';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M8.5 4V3a1.5 1.5 0 0 1 3 0v1M8 16a2 2 0 0 0 4 0M5 8a5 4 0 0 1 10 0v3.5l2 3V16H3v-1.5l2-3Z');
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.5'); path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round'); svg.append(path); badge.append(svg);
    return badge;
  }
  function decorate() {
    const channels = new Map(model.snapshot().channels.map(c => [c.id, c]));
    for (const e of document.querySelectorAll('[data-qa-channel-sidebar-channel-id]')) {
      const id = e.getAttribute('data-qa-channel-sidebar-channel-id'), emoji = model.binding(id)?.emoji || '';
      if (channels.get(id)?.notificationMode === 'mentions') {
        e.setAttribute('data-slackmoji-mentions', 'true');
        e.classList.add('p-channel_sidebar__channel--muted');
        if (!e.querySelector('.slackmoji-mentions-bell')) {
          e.insertBefore(mentionsBadge(), e.querySelector('.p-channel_sidebar__channel_suffix'));
        }
      } else clearMentions(e);
      const icon = e.querySelector('.p-channel_sidebar__channel_icon_prefix');
      const symbol = icon?.querySelector('[data-sidebar-channel-icon]')?.getAttribute('data-sidebar-channel-icon');
      const replacement = ['channel', 'lock'].includes(symbol) ? emoji : '';
      if (icon && icon.getAttribute('data-slackmoji-emoji') !== replacement) {
        if (replacement) icon.setAttribute('data-slackmoji-emoji', replacement); else icon.removeAttribute('data-slackmoji-emoji');
      }
    }
  }
  function refresh() {
    if (stopped) return;
    model.reconcile(snapshot());
    sidebar.forceUpdate();
    decorate(); onChange();
  }
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { try { refresh(); } catch { stop(); onFailure('Slack changed its sidebar. Overlay disabled safely.'); } }, 180);
  }
  async function waitFor(get, timeout = 5000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = get(); if (value) return value;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    throw new Error('Slack did not finish the section change. Try again.');
  }
  async function obtainMoveAction(channelID) {
    if (moveAction) return moveAction;
    const sectionId = snapshot().channels.find(c => c.id === channelID)?.sectionId;
    if (sectionId) sidebar.props.setChannelSectionCollapsed({ channelSectionId: sectionId, isCollapsed: false, reason: 'emoji-editor' });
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
  async function move(channelID, sectionID) {
    if (moving) throw new Error('Wait for the current move to finish.');
    const snap = snapshot(), channel = snap.channels.find(c => c.id === channelID);
    if (channel?.member !== true || !snap.sections.some(s => s.id === sectionID && s.custom)) throw new Error('Invalid channel or section.');
    if (channel.sectionId === sectionID) return;
    moving = true;
    try {
      const action = await obtainMoveAction(channelID);
      await action({ channelIds: [channelID], channelSectionId: sectionID, reason: 'emoji-editor-select' });
      await waitFor(() => snapshot().channels.find(c => c.id === channelID)?.sectionId === sectionID, 10000);
    } finally { closeMoveMenu(); moving = false; }
  }
  function collapseAll() {
    const sections = Object.values(sidebar.props.sidebarSections).filter(s => !s.isCollapsed);
    for (const section of sections) sidebar.props.setChannelSectionCollapsed({
      channelSectionId: section.channelSection.id, isCollapsed: true, reason: 'slackmoji-collapse-all',
    });
    inboxCollapsed = true;
    refresh();
    return sections.length;
  }
  function stop() {
    if (stopped) return;
    stopped = true; clearTimeout(timer); unsubscribe?.(); observer?.disconnect();
    document.querySelectorAll('[data-slackmoji-mentions]').forEach(clearMentions);
    if (sidebar && originalRender) { sidebar.render = originalRender; sidebar.forceUpdate(); }
    document.querySelectorAll('[data-slackmoji-emoji]').forEach(e => e.removeAttribute('data-slackmoji-emoji'));
  }
  discover(); model.reconcile(snapshot());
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
  return { refresh, move, collapseAll, stop, snapshot, healthy: () => !stopped && document.querySelector(selector)?.isConnected,
    status: () => ({ active: !stopped, channels: model.snapshot().channels.filter(c => c.member).length,
      assigned: Object.keys(model.serialize().bindings).length, unorganized: model.unorganized().length }) };
}
