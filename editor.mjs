export function createEditor(model, actions, css) {
  const host = document.createElement('span');
  host.id = 'slackmoji-editor';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style'); style.textContent = css; shadow.append(style);
  const make = (tag, text, attributes = {}) => {
    const e = document.createElement(tag); if (text !== undefined) e.textContent = text;
    for (const [key, value] of Object.entries(attributes)) e.setAttribute(key, value);
    return e;
  };
  const launch = make('button', '🎨', { class: 'launch', title: 'Channel emojis', 'aria-label': 'Channel emojis' });
  const dialog = make('dialog', undefined, { 'aria-labelledby': 'emoji-title' });
  shadow.append(launch, dialog);
  const header = make('header');
  const titleBlock = make('div'); titleBlock.append(make('h1', 'Channel emojis', { id: 'emoji-title' }), make('p', 'Your channels. Your shorthand.'));
  const close = make('button', '×', { class: 'close', 'aria-label': 'Close emoji editor' });
  header.append(titleBlock, close); dialog.append(header);
  const body = make('div', undefined, { class: 'body' }); dialog.append(body);
  const left = make('section', undefined, { class: 'channel-list', 'aria-label': 'Choose a channel' });
  const search = make('input', undefined, { type: 'search', placeholder: 'Find a channel', 'aria-label': 'Find a channel' });
  const unorganizedLabel = make('label', undefined, { class: 'unorganized-toggle' });
  const unorganizedOnly = make('input', undefined, { type: 'checkbox' });
  unorganizedLabel.append(unorganizedOnly, document.createTextNode(' Only unorganized'));
  const results = make('div', undefined, { class: 'results' }); left.append(search, unorganizedLabel, results);
  const right = make('section', undefined, { class: 'details', 'aria-label': 'Channel settings' });
  body.append(left, right);
  const status = make('p', '', { role: 'status', class: 'status', 'aria-live': 'polite' });
  const footer = make('footer'); const exportButton = make('button', 'Export settings', { class: 'quiet' });
  const disable = make('button', 'Disable overlay', { class: 'quiet' });
  footer.append(status, exportButton, disable); dialog.append(footer);
  const rail = make('div', undefined, { id: 'slackmoji-rail-control' });
  const collapse = make('button', undefined, {
    type: 'button', class: 'c-button-unstyled p-tab_rail__button slackmoji-collapse-all',
    'aria-label': 'Collapse all sections', title: 'Collapse all sections',
  });
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M4 4h16M4 20h16M8 10l4-4 4 4M8 14l4 4 4-4');
  path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8'); path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round'); icon.append(path);
  collapse.append(icon, make('span', 'Collapse all')); rail.append(collapse);
  collapse.onclick = async () => {
    collapse.disabled = true;
    try { await actions.collapseAll(); collapse.title = 'All sections collapsed'; }
    catch { collapse.title = 'Could not collapse sections. Try again.'; }
    finally { collapse.disabled = false; }
  };
  let chosen, busy = false, lastFocus, listKey;
  function sectionName(id) { return model.snapshot().sections.find(s => s.id === id)?.name || 'Unorganized'; }
  function list() {
    const key = JSON.stringify([chosen, search.value, unorganizedOnly.checked,
      model.snapshot().channels.map(c => [c.id, c.name, c.member, c.unknown, c.archived, c.sectionId, model.binding(c.id)?.emoji])]);
    if (key === listKey) return;
    listKey = key;
    results.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase();
    const pending = new Set(model.unorganized().map(c => c.id));
    const matches = model.snapshot().channels.filter(c => c.member && !c.unknown && !c.archived &&
      (!unorganizedOnly.checked || pending.has(c.id)) && c.name.toLocaleLowerCase().includes(query));
    matches.sort((a, b) => Number(pending.has(b.id)) - Number(pending.has(a.id)) || a.name.localeCompare(b.name));
    if (!matches.length) results.append(make('p', 'No matching channels.', { class: 'empty' }));
    for (const c of matches) {
      const button = make('button', undefined, { class: `channel${chosen === c.id ? ' selected' : ''}`, 'aria-pressed': String(chosen === c.id) });
      const label = make('span', `${model.binding(c.id)?.emoji || (pending.has(c.id) ? '📥' : '#')} ${c.name}`);
      const caption = make('small', pending.has(c.id) ? 'Unorganized' : sectionName(c.sectionId));
      button.append(label, caption); button.onclick = () => { chosen = c.id; list(); detail(); right.querySelector('select')?.focus(); };
      results.append(button);
    }
  }
  function detail() {
    right.replaceChildren(); status.textContent = '';
    const channel = model.snapshot().channels.find(c => c.id === chosen);
    if (!channel) {
      right.append(make('div', '🎨', { class: 'hero-emoji' }), make('h2', 'Make the sidebar yours'),
        make('p', 'Choose a channel, give it an emoji, then arrange the emoji order for its section.', { class: 'intro' }));
      return;
    }
    const binding = model.binding(chosen);
    right.append(make('h2', channel.name));
    if (!model.snapshot().sections.some(s => s.custom)) {
      right.append(make('p', 'Create a custom sidebar section in Slack first, then reopen this editor.', { class: 'intro' }));
      return;
    }
    const form = make('form');
    const sectionLabel = make('label', 'Section', { for: 'emoji-section' });
    const section = make('select', undefined, { id: 'emoji-section' });
    for (const s of model.snapshot().sections.filter(s => s.custom)) section.append(make('option', s.name, { value: s.id }));
    section.value = binding?.sectionId || channel.sectionId || section.options[0]?.value;
    if (!section.value && section.options[0]) section.value = section.options[0].value;
    const emojiLabel = make('label', 'Channel emoji', { for: 'emoji-value' });
    const emoji = make('input', undefined, { id: 'emoji-value', autocomplete: 'off', maxlength: '32', placeholder: 'Choose or paste one emoji' });
    emoji.value = binding?.emoji || '';
    const palette = make('div', undefined, { class: 'palette', 'aria-label': 'Suggested emojis' });
    const orderArea = make('div', undefined, { class: 'order-area' });
    const save = make('button', 'Save channel', { type: 'submit', class: 'primary' });
    const preview = make('p', undefined, { class: 'preview', 'aria-live': 'polite' });
    function updatePreview() { preview.textContent = `${emoji.value || '#'} ${channel.name}`; }
    function order() {
      palette.replaceChildren(); orderArea.replaceChildren();
      const emojis = model.order(section.value);
      for (const value of [...new Set([...emojis, '📌', '💬', '🔧', '🚧', '🤝', '📣', '🔔', '🎯'])]) {
        const b = make('button', value, { type: 'button', 'aria-label': `Use ${value}`, class: 'emoji-choice' });
        b.onclick = () => { emoji.value = value; updatePreview(); }; palette.append(b);
      }
      orderArea.append(make('h3', 'Emoji order'), make('p', 'Within each emoji: All → Just mentions → Muted, each A–Z.', { class: 'hint' }));
      if (!emojis.length) orderArea.append(make('p', 'Save an emoji to start this section’s order.', { class: 'hint' }));
      const chips = make('div', undefined, { class: 'order-chips' });
      emojis.forEach((value, i) => {
        const chip = make('span', undefined, { class: 'order-chip' });
        const earlier = make('button', '←', { type: 'button', 'aria-label': `Move ${value} earlier` });
        const later = make('button', '→', { type: 'button', 'aria-label': `Move ${value} later` });
        earlier.disabled = i === 0; later.disabled = i === emojis.length - 1;
        function move(direction) {
          model.reorder(section.value, value, direction); actions.changed(); order();
          status.textContent = 'Emoji order saved.';
          const index = model.order(section.value).indexOf(value);
          const focusDirection = direction < 0 && index > 0 ? 'earlier' : index < emojis.length - 1 ? 'later' : 'earlier';
          [...orderArea.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === `Move ${value} ${focusDirection}`)?.focus();
        }
        earlier.onclick = () => move(-1); later.onclick = () => move(1);
        chip.append(earlier, make('span', value), later); chips.append(chip);
      });
      orderArea.append(chips);
    }
    section.onchange = order; emoji.oninput = updatePreview;
    form.append(sectionLabel, section, emojiLabel, emoji, palette, preview, save, orderArea);
    right.append(form); order(); updatePreview();
    form.onsubmit = async event => {
      event.preventDefault(); if (busy) return;
      const value = emoji.value.trim();
      if (value && !model.validEmoji(value)) { status.textContent = 'Choose one emoji, or leave it blank.'; emoji.focus(); return; }
      busy = true; save.disabled = true; status.textContent = 'Saving…';
      const targetID = section.value;
      try {
        if (model.snapshot().channels.find(c => c.id === chosen)?.sectionId !== targetID) {
          dialog.close(); await actions.move(chosen, targetID); dialog.showModal();
        }
        model.assign(chosen, targetID, value); actions.changed(); list(); order();
        status.textContent = 'Saved. Your sidebar is updated.';
      } catch (error) {
        if (!dialog.open) dialog.showModal();
        status.textContent = error.message || 'Could not save. Your settings were kept.';
      } finally { busy = false; save.disabled = false; }
    };
  }
  function open(id) {
    lastFocus = shadow.activeElement || document.activeElement; chosen = id || chosen;
    list(); detail(); if (!dialog.open) dialog.showModal(); search.focus();
  }
  launch.onclick = () => open();
  close.onclick = () => dialog.close();
  dialog.addEventListener('close', () => { if (!busy) lastFocus?.focus(); });
  search.oninput = list; unorganizedOnly.onchange = list;
  exportButton.onclick = () => {
    const blob = new Blob([JSON.stringify(model.serialize(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = make('a', undefined, { href: url, download: 'slackmoji-settings.json' });
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = 'Settings exported.';
  };
  disable.onclick = () => { dialog.close(); actions.disable(); };
  function mount() {
    const anchor = document.querySelector('[data-qa="sweeper_button"]')?.parentElement;
    if (anchor && host.parentElement !== anchor.parentElement) anchor.before(host);
    const tabs = document.querySelector('[data-qa="tab_rail_browse_button"]')?.closest('[role="tablist"]');
    if (tabs && rail.parentElement !== tabs) tabs.append(rail);
    return host.isConnected;
  }
  mount();
  return { open, mount, refresh: () => { if (dialog.open && !busy) list(); },
    destroy: () => { dialog.close(); host.remove(); rail.remove(); }, notify: text => { status.textContent = text; },
    isOpen: () => dialog.open };
}
