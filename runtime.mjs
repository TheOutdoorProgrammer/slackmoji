export function installOverlay({ createModel, createAdapter, createEditor, css }) {
  const name = '__slackmoji';
  const workspace = location.pathname.match(/^\/client\/([^/]+)/)?.[1];
  if (!['app.slack.com', 'app.slack-gov.com'].includes(location.hostname) || !/^T[A-Z0-9]+$/.test(workspace || '')) return { skipped: true };
  const seed = { workspaceId: workspace, sections: [] };
  if (globalThis[name]?.status().active) return globalThis[name].status();
  const storageKey = `slackmoji.v1.${workspace}`;
  if (localStorage.getItem(`${storageKey}.disabled`) === 'true') return { disabled: true };
  let adapter, editor, watchdog, style, model, lastSaved = '', failure;
  function save() {
    const serialized = JSON.stringify(model.serialize());
    if (serialized !== lastSaved) { localStorage.setItem(storageKey, serialized); lastSaved = serialized; }
  }
  function disable(persist = true) {
    if (persist) localStorage.setItem(`${storageKey}.disabled`, 'true');
    clearInterval(watchdog); adapter?.stop(); editor?.destroy(); style?.remove();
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
      .slackmoji-mentions-bell{display:inline-flex;align-items:center;flex:none;width:15px;height:15px;
        color:var(--_sidebar-row-color,currentColor);}
      .slackmoji-mentions-bell svg{width:100%;height:100%;}
      .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji]{position:relative;}
      .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji] > [data-sidebar-channel-icon]{opacity:0;}
      .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji]::after{
        content:attr(data-slackmoji-emoji);position:absolute;inset:0;display:grid;place-items:center;
        font-size:16px;line-height:1;pointer-events:none;
      }
      [role="treeitem"]:is(:hover,:focus-within) .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji] > [data-sidebar-channel-icon]{opacity:1;}
      [role="treeitem"]:is(:hover,:focus-within) .p-channel_sidebar__channel_icon_prefix[data-slackmoji-emoji]::after{opacity:0;}
      .slackmoji-inbox{background:none;border:0;color:inherit;font:inherit;font-weight:700;width:100%;height:100%;text-align:left;padding-left:16px;cursor:pointer;}
    `;
    document.head.append(style);
    adapter = createAdapter(model, () => { save(); editor?.refresh(); }, failed);
    editor = createEditor(model, {
      move: (id, section) => adapter.move(id, section),
      collapseAll: () => adapter.collapseAll(),
      changed: () => { save(); adapter.refresh(); }, disable,
    }, css);
    save();
    watchdog = setInterval(() => {
      if (location.pathname.match(/^\/client\/([^/]+)/)?.[1] !== workspace) { disable(false); return; }
      if (!adapter.healthy()) { disable(false); return; }
      editor.mount();
    }, 2000);
    globalThis[name] = {
      status: () => ({ ...(adapter?.status() || { active: false }), error: failure }),
      disable, open: id => editor.open(id), export: () => model.serialize(),
    };
    return globalThis[name].status();
  } catch (error) {
    disable(error.message !== 'Slack sidebar adapter unavailable.');
    return { active: false, error: error.message || 'Overlay initialization failed.' };
  }
}
