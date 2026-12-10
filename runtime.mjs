export function installOverlay({ createModel, createAdapter, createEditor, createThreadAttention, createSlackThunkFinder, createAutoOrganizer, css }) {
  const name = '__slackmoji';
  const workspace = location.pathname.match(/^\/client\/([^/]+)/)?.[1];
  if (!['app.slack.com', 'app.slack-gov.com'].includes(location.hostname) || !/^T[A-Z0-9]+$/.test(workspace || '')) return { skipped: true };
  const seed = { workspaceId: workspace, sections: [] };
  if (globalThis[name]?.status().active) return globalThis[name].status();
  const storageKey = `slackmoji.v1.${workspace}`;
  if (localStorage.getItem(`${storageKey}.disabled`) === 'true') return { disabled: true };
  let adapter, editor, organizer, watchdog, style, model, lastSaved = '', failure;
  function save() {
    const serialized = JSON.stringify(model.serialize());
    if (serialized !== lastSaved) { localStorage.setItem(storageKey, serialized); lastSaved = serialized; }
  }
  function disable(persist = true) {
    if (persist) localStorage.setItem(`${storageKey}.disabled`, 'true');
    clearInterval(watchdog); organizer?.stop(); adapter?.stop(); editor?.destroy(); style?.remove();
  }
  function failed(message) {
    failure = message; disable();
    console.warn('[slackmoji]', message);
  }
  try {
    const saved = localStorage.getItem(storageKey);
    model = createModel(seed, saved ? JSON.parse(saved) : undefined);
    style = document.createElement('style'); style.id = 'slackmoji-style';
    style.textContent = `
      #slackmoji-rail-control{position:relative;z-index:1;flex:none;display:flex;justify-content:center;margin-top:8px;}
      .slackmoji-collapse-all{display:flex!important;flex-direction:column;align-items:center;gap:4px;
        width:64px;height:64px;flex:none;padding:8px 4px!important;border-radius:8px;color:inherit;}
      .slackmoji-collapse-all svg{width:22px;height:22px;flex:none;}
      .slackmoji-collapse-all span{font-size:11px;line-height:13px;max-width:54px;text-align:center;}
      .slackmoji-collapse-all:hover{background:color-mix(in srgb,currentColor 12%,transparent);}
      .slackmoji-collapse-all:focus-visible{outline:2px solid currentColor;outline-offset:-2px;}
      .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji]{position:relative;}
      .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji] > [data-sidebar-channel-icon]{opacity:0;}
      .p-channel_sidebar__channel--mpim .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji]::before,
      .p-channel_sidebar__channel--mpim .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji] > *{opacity:0;}
      .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji]::after{
        content:attr(data-slackmoji-emoji);position:absolute;inset:0;display:grid;place-items:center;
        font-size:16px;line-height:1;pointer-events:none;
      }
      [role="treeitem"]:is(:hover,:focus-within) .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji] > [data-sidebar-channel-icon]{opacity:1;}
      [role="treeitem"]:is(:hover,:focus-within) .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji]::after{opacity:0;}
      [role="treeitem"]:is(:hover,:focus-within) .p-channel_sidebar__channel--mpim .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji]::before,
      [role="treeitem"]:is(:hover,:focus-within) .p-channel_sidebar__channel--mpim .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji] > *{opacity:1;}
      .p-channel_sidebar__name[data-slackmoji-original-name]{display:none!important;}
      .slackmoji-local-section{background:none;border:0;color:inherit;font:inherit;font-weight:700;width:100%;height:100%;
        text-align:left;padding-left:16px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      .slackmoji-local-section:focus-visible{outline:2px solid currentColor;outline-offset:-2px;}
      .slackmoji-thread-row{display:flex;align-items:center;gap:6px;width:100%;height:100%;box-sizing:border-box;
        background:none;border:0;border-radius:6px;color:inherit;font:inherit;text-align:left;padding:0 8px 0 28px;cursor:pointer;}
      .slackmoji-thread-row:is(:hover,[aria-current="true"]){background:color-mix(in srgb,currentColor 12%,transparent);}
      .slackmoji-thread-row:focus-visible{outline:2px solid currentColor;outline-offset:-2px;}
      .slackmoji-thread-row[data-unread="true"]{font-weight:700;}
      .slackmoji-thread-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
      .slackmoji-thread-time{margin-left:auto;white-space:nowrap;font-size:.85em;opacity:.8;}
    `;
    document.head.append(style);
    const changed = () => { save(); editor?.refresh(); };
    adapter = createAdapter(model, () => { changed(); void organizer?.refresh(); }, failed, createThreadAttention, createSlackThunkFinder());
    organizer = createAutoOrganizer(model, adapter, changed);
    editor = createEditor(model, {
      move: (id, section) => adapter.move(id, section),
      collapseAll: () => adapter.collapseAll(),
      changed: () => { save(); adapter.refresh(); }, disable,
      autoOrganize: organizer,
    }, css);
    save();
    void organizer.refresh();
    watchdog = setInterval(() => {
      if (location.pathname.match(/^\/client\/([^/]+)/)?.[1] !== workspace) { disable(false); return; }
      if (!adapter.healthy()) { disable(false); return; }
      editor.mount();
    }, 2000);
    globalThis[name] = {
      status: () => ({ ...(adapter?.status() || { active: false }), autoOrganize: organizer.status(), error: failure }),
      disable, open: id => editor.open(id), export: () => model.serialize(),
    };
    return globalThis[name].status();
  } catch (error) {
    disable(error.message !== 'Slack sidebar adapter unavailable.');
    return { active: false, error: error.message || 'Overlay initialization failed.' };
  }
}
