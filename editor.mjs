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
  // Slack sees shadow-root keyboard events as targeting the editor host.
  for (const event of ['keydown', 'keypress', 'keyup']) dialog.addEventListener(event, e => e.stopPropagation());
  shadow.append(launch, dialog);
  const header = make('header');
  const titleBlock = make('div'); titleBlock.append(make('h1', 'Channel emojis', { id: 'emoji-title' }), make('p', 'Your channels. Your shorthand.'));
  const close = make('button', '×', { class: 'close', 'aria-label': 'Close emoji editor' });
  const autoTab = make('button', 'Auto-organize', { type: 'button', class: 'quiet', 'aria-pressed': 'false' });
  const headerActions = make('div', undefined, { class: 'header-actions' });
  headerActions.append(autoTab, close);
  header.append(titleBlock, headerActions); dialog.append(header);
  const body = make('div', undefined, { class: 'body' }); dialog.append(body);
  const left = make('section', undefined, { class: 'channel-list', 'aria-label': 'Choose a conversation' });
  const search = make('input', undefined, { type: 'search', placeholder: 'Find a conversation', 'aria-label': 'Find a conversation' });
  const conversationType = make('select', undefined, { 'aria-label': 'Conversation type', class: 'conversation-type' });
  conversationType.append(make('option', 'All conversations', { value: 'all' }),
    make('option', 'Channels', { value: 'channels' }), make('option', 'Group DMs', { value: 'group-dms' }));
  const unorganizedLabel = make('label', undefined, { class: 'unorganized-toggle' });
  const unorganizedOnly = make('input', undefined, { type: 'checkbox' });
  unorganizedLabel.append(unorganizedOnly, document.createTextNode(' Only unorganized'));
  const results = make('div', undefined, { class: 'results' }); left.append(search, conversationType, unorganizedLabel, results);
  const right = make('section', undefined, { class: 'details', 'aria-label': 'Conversation settings' });
  body.append(left, right);
  const automation = make('section', undefined, { class: 'automation', 'aria-label': 'Auto-organize rules', hidden: '' });
  dialog.append(automation);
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
    const key = JSON.stringify([chosen, search.value, conversationType.value, unorganizedOnly.checked,
      model.snapshot().channels.map(c => [c.id, c.name, c.member, c.unknown, c.archived, c.sectionId, model.emoji(c.id), model.groupDM(c.id)])]);
    if (key === listKey) return;
    listKey = key;
    results.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase();
    const pending = new Set(model.unorganized().map(c => c.id));
    const matches = model.snapshot().channels.filter(c => c.member && !c.unknown && !c.archived &&
      (conversationType.value === 'all' || (conversationType.value === 'group-dms') === Boolean(c.groupDM)) &&
      (!unorganizedOnly.checked || pending.has(c.id)) && [c.name, model.name(c)].some(name => name.toLocaleLowerCase().includes(query)));
    matches.sort((a, b) => Number(pending.has(b.id)) - Number(pending.has(a.id)) || model.name(a).localeCompare(model.name(b)));
    if (!matches.length) results.append(make('p', 'No matching conversations.', { class: 'empty' }));
    for (const c of matches) {
      const button = make('button', undefined, { class: `channel${chosen === c.id ? ' selected' : ''}`, 'aria-pressed': String(chosen === c.id) });
      const symbol = model.emoji(c.id) || (pending.has(c.id) ? '📥' : c.groupDM ? '💬' : '#');
      const label = make('span', `${symbol} ${model.name(c)}`);
      const location = pending.has(c.id) ? 'Unorganized' : !c.sectionId && c.groupDM ? 'Direct messages' : sectionName(c.sectionId);
      const caption = make('small', [c.groupDM && 'Group DM', location, model.groupDM(c.id)?.hidden && 'Hidden'].filter(Boolean).join(' · '));
      button.append(label, caption); button.onclick = () => { chosen = c.id; list(); detail(); right.querySelector('select')?.focus(); };
      results.append(button);
    }
  }
  function detail() {
    right.replaceChildren(); status.textContent = '';
    const channel = model.snapshot().channels.find(c => c.id === chosen);
    if (!channel) {
      right.append(make('div', '🎨', { class: 'hero-emoji' }), make('h2', 'Choose a conversation'),
        make('p', 'Set an emoji for a channel or group DM and arrange its section’s emoji order.', { class: 'intro' }));
      return;
    }
    const binding = model.binding(chosen);
    const group = channel.groupDM ? model.groupDM(chosen) : undefined;
    const customSections = model.snapshot().sections.filter(s => s.custom);
    const heading = make('h2', model.name(channel));
    right.append(heading);
    if (!channel.groupDM && !customSections.length) {
      right.append(make('p', 'Create a custom sidebar section in Slack first, then reopen this editor.', { class: 'intro' }));
      return;
    }
    const form = make('form');
    const sectionLabel = make('label', 'Section', { for: 'emoji-section' });
    const section = make('select', undefined, { id: 'emoji-section' });
    if (channel.groupDM && !customSections.some(s => s.id === channel.sectionId)) {
      section.append(make('option', 'Keep current section', { value: '' }));
    }
    for (const s of customSections) section.append(make('option', s.name, { value: s.id }));
    section.value = binding?.sectionId || channel.sectionId || section.options[0]?.value;
    if (section.selectedIndex < 0) section.selectedIndex = 0;
    const emojiLabel = make('label', channel.groupDM ? 'Group DM emoji' : 'Channel emoji', { for: 'emoji-value' });
    const emoji = make('input', undefined, { id: 'emoji-value', autocomplete: 'off', maxlength: '32', placeholder: 'Choose or paste one emoji' });
    emoji.value = model.emoji(chosen);
    const alias = make('input', undefined, { id: 'group-dm-alias', maxlength: '80', autocomplete: 'off', placeholder: 'Use Slack’s name' });
    alias.value = group?.alias || '';
    const hidden = make('input', undefined, { id: 'group-dm-hidden', type: 'checkbox' });
    hidden.checked = group?.hidden === true;
    const palette = make('div', undefined, { class: 'palette', 'aria-label': 'Suggested emojis' });
    const orderArea = make('div', undefined, { class: 'order-area' });
    const save = make('button', channel.groupDM ? 'Save group DM' : 'Save channel', { type: 'submit', class: 'primary' });
    const preview = make('p', undefined, { class: 'preview', 'aria-live': 'polite' });
    function updatePreview() { preview.textContent = `${emoji.value || (channel.groupDM ? '💬' : '#')} ${alias.value.trim() || channel.name}`; }
    function order() {
      palette.replaceChildren(); orderArea.replaceChildren();
      const sectionId = section.value;
      const emojis = model.order(sectionId);
      orderArea.hidden = !sectionId;
      for (const value of [...new Set([...emojis, '📌', '💬', '🔧', '🚧', '🤝', '📣', '🔔', '🎯'])]) {
        const b = make('button', value, { type: 'button', 'aria-label': `Use ${value}`, class: 'emoji-choice' });
        b.onclick = () => { emoji.value = value; updatePreview(); }; palette.append(b);
      }
      orderArea.append(make('h3', 'Emoji order'), make('p', 'Within each emoji: unmuted A–Z, then muted A–Z.', { class: 'hint' }));
      if (!emojis.length) orderArea.append(make('p', 'Save an emoji to start this section’s order.', { class: 'hint' }));
      const chips = make('div', undefined, { class: 'order-chips' });
      emojis.forEach((value, i) => {
        const chip = make('span', undefined, { class: 'order-chip' });
        const earlier = make('button', '←', { type: 'button', 'aria-label': `Move ${value} earlier` });
        const later = make('button', '→', { type: 'button', 'aria-label': `Move ${value} later` });
        earlier.disabled = i === 0; later.disabled = i === emojis.length - 1;
        function move(direction) {
          model.reorder(sectionId, value, direction); actions.changed(); order();
          status.textContent = 'Emoji order saved.';
          const index = model.order(sectionId).indexOf(value);
          const focusDirection = direction < 0 && index > 0 ? 'earlier' : index < emojis.length - 1 ? 'later' : 'earlier';
          [...orderArea.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === `Move ${value} ${focusDirection}`)?.focus();
        }
        earlier.onclick = () => move(-1); later.onclick = () => move(1);
        chip.append(earlier, make('span', value), later); chips.append(chip);
      });
      orderArea.append(chips);
    }
    section.onchange = order; emoji.oninput = updatePreview; alias.oninput = updatePreview;
    form.append(sectionLabel, section, emojiLabel, emoji, palette);
    if (channel.groupDM) {
      const hideLabel = make('label', undefined, { class: 'hide-group-dm' });
      hideLabel.append(hidden, document.createTextNode('Hide from regular sidebar sections'));
      form.append(make('label', 'Local name', { for: 'group-dm-alias' }), alias, hideLabel,
        make('p', 'Unread, unmuted group DMs still appear in Needs Attention.', { class: 'hint' }));
    }
    form.append(preview, save, orderArea);
    right.append(form); order(); updatePreview();
    form.onsubmit = async event => {
      event.preventDefault(); if (busy) return;
      const value = emoji.value.trim();
      if (value && !model.validEmoji(value)) { status.textContent = 'Choose one emoji, or leave it blank.'; emoji.focus(); return; }
      busy = true; save.disabled = true; status.textContent = 'Saving…';
      const targetID = section.value;
      try {
        if (targetID && model.snapshot().channels.find(c => c.id === channel.id)?.sectionId !== targetID) {
          dialog.close(); await actions.move(channel.id, targetID); dialog.showModal();
        }
        if (channel.groupDM) model.setGroupDM(channel.id, { alias: alias.value, emoji: value, hidden: hidden.checked });
        else model.assign(channel.id, targetID, value);
        actions.changed(); list(); order();
        heading.textContent = channel.groupDM ? model.name(channel) : channel.name;
        status.textContent = 'Saved. Your sidebar is updated.';
      } catch (error) {
        if (!dialog.open) dialog.showModal();
        status.textContent = error.message || 'Could not save. Your settings were kept.';
      } finally { busy = false; save.disabled = false; }
    };
  }
  let editingRule = -1, previewVersion = 0;
  const automationStatus = make('p', '', { class: 'hint', role: 'status' });

  function refreshAutomationStatus() {
    const { pending, moved, issue } = actions.autoOrganize.status();
    const text = [pending ? `${pending} waiting` : '', moved ? `${moved} organized this session` : '', issue]
      .filter(Boolean).join(' · ');
    if (automationStatus.textContent !== text) automationStatus.textContent = text;
    automationStatus.hidden = !text;
  }

  function renderAutomation() {
    previewVersion++;
    const rules = model.autoRules();
    const sections = model.snapshot().sections.filter(section => section.custom);
    automation.replaceChildren(make('h2', 'Auto-organize rules'),
      make('p', 'The first matching rule applies to a newly joined channel. Each pattern matches the full channel name, without the #.', { class: 'intro' }));
    const savedRules = make('ol', undefined, { class: 'auto-rules' });
    function updateRules(next, message) {
      model.setAutoRules(next);
      editingRule = -1;
      actions.changed();
      actions.autoOrganize.rulesChanged();
      renderAutomation();
      status.textContent = message;
    }
    rules.forEach((rule, index) => {
      const row = make('li');
      const summary = make('div', undefined, { class: 'auto-rule-summary' });
      const target = sections.find(section => section.id === rule.sectionId);
      summary.append(make('code', rule.pattern), make('small', target ? `${rule.emoji ? `${rule.emoji} ` : ''}${target.name}` : 'Section unavailable'));
      const controls = make('div', undefined, { class: 'auto-actions' });
      const edit = make('button', 'Edit', { type: 'button', 'aria-label': `Edit rule ${index + 1}` });
      edit.onclick = () => {
        editingRule = index;
        renderAutomation();
        automation.querySelector('#auto-pattern')?.focus();
      };
      const remove = make('button', 'Remove', { type: 'button', 'aria-label': `Remove rule ${index + 1}` });
      remove.onclick = () => updateRules(rules.filter((_, position) => position !== index), 'Rule removed.');
      const up = make('button', '↑', { type: 'button', 'aria-label': `Move rule ${index + 1} earlier` });
      up.disabled = index === 0;
      up.onclick = () => {
        const rebuilt = [...rules];
        [rebuilt[index - 1], rebuilt[index]] = [rebuilt[index], rebuilt[index - 1]];
        updateRules(rebuilt, 'Rule order saved.');
      };
      controls.append(up, edit, remove);
      row.append(summary, controls);
      savedRules.append(row);
    });
    if (rules.length) automation.append(savedRules);
    else automation.append(make('p', 'No rules yet.', { class: 'empty' }));

    if (sections.length) {
      const rule = rules[editingRule];
      const form = make('form', undefined, { class: 'auto-form' });
      const pattern = make('input', undefined, { id: 'auto-pattern', required: '', maxlength: '200', placeholder: 'sales-.*-warroom', spellcheck: 'false' });
      pattern.value = rule?.pattern || '';
      const section = make('select', undefined, { id: 'auto-section', required: '' });
      section.append(make('option', 'Choose a section', { value: '' }));
      for (const item of sections) section.append(make('option', item.name, { value: item.id }));
      section.value = sections.some(item => item.id === rule?.sectionId) ? rule.sectionId : '';
      const emoji = make('input', undefined, { id: 'auto-emoji', maxlength: '32', autocomplete: 'off', placeholder: 'Optional' });
      emoji.value = rule?.emoji || '';
      const saveRule = make('button', rule ? 'Save rule' : 'Add rule', { class: 'primary', type: 'submit' });
      const controls = make('div', undefined, { class: 'auto-actions' });
      controls.append(saveRule);
      if (rule) {
        const cancel = make('button', 'Cancel', { type: 'button' });
        cancel.onclick = () => { editingRule = -1; renderAutomation(); };
        controls.append(cancel);
      }
      form.append(make('label', 'Channel name pattern', { for: 'auto-pattern' }), pattern,
        make('label', 'Move to section', { for: 'auto-section' }), section,
        make('label', 'Channel emoji', { for: 'auto-emoji' }), emoji, controls);
      form.onsubmit = event => {
        event.preventDefault();
        const next = { pattern: pattern.value.trim(), sectionId: section.value, emoji: emoji.value.trim() };
        const updated = [...rules];
        if (rule) updated[editingRule] = next;
        else updated.push(next);
        try {
          updateRules(updated, 'Rule saved.');
          automation.querySelector('#auto-pattern')?.focus();
        } catch (error) { status.textContent = error.message; }
      };
      automation.append(form);
    } else automation.append(make('p', 'Create a custom sidebar section in Slack to add a rule.', { class: 'hint' }));

    if (rules.length) {
      const check = make('button', 'Preview existing matches', { type: 'button' });
      const matches = make('div', undefined, { class: 'auto-preview' });
      check.onclick = async () => {
        const version = previewVersion;
        check.disabled = true;
        matches.replaceChildren(make('p', 'Checking Unorganized channels…', { class: 'hint' }));
        try {
          const found = await actions.autoOrganize.preview();
          if (version !== previewVersion) return;
          if (!found.length) { matches.replaceChildren(make('p', 'No Unorganized channels match.', { class: 'hint' })); return; }
          const list = make('ul', undefined, { class: 'auto-preview-list' });
          for (const { channel, rule } of found) list.append(make('li', `#${channel.name} → ${sectionName(rule.sectionId)} ${rule.emoji}`.trim()));
          const apply = make('button', `Apply to ${found.length} ${found.length === 1 ? 'channel' : 'channels'}`, { type: 'button' });
          apply.onclick = () => {
            const count = actions.autoOrganize.apply(found);
            matches.replaceChildren(make('p', count ? `${count} queued for auto-organization.` : 'These channels are no longer eligible.', { class: 'hint' }));
          };
          matches.replaceChildren(list, apply);
        } catch (error) {
          if (version === previewVersion) matches.replaceChildren(make('p', error.message, { class: 'hint' }));
        } finally { check.disabled = false; }
      };
      automation.append(check, matches);
    }
    automation.append(automationStatus);
    refreshAutomationStatus();
  }

  function showAutomation(show) {
    automation.hidden = !show;
    body.hidden = show;
    autoTab.setAttribute('aria-pressed', String(show));
    status.textContent = '';
    if (show) renderAutomation();
    else { previewVersion++; list(); }
  }
  autoTab.onclick = () => showAutomation(automation.hidden);
  function open(id) {
    lastFocus = shadow.activeElement || document.activeElement; chosen = id || chosen;
    showAutomation(false); detail(); if (!dialog.open) dialog.showModal(); search.focus();
  }
  launch.onclick = () => open();
  close.onclick = () => dialog.close();
  dialog.addEventListener('close', () => { if (!busy) lastFocus?.focus(); });
  search.oninput = list; unorganizedOnly.onchange = list; conversationType.onchange = list;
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
  return { open, mount, refresh: () => { if (dialog.open && !busy) {
    if (automation.hidden) list(); else refreshAutomationStatus();
  } },
    destroy: () => { dialog.close(); host.remove(); rail.remove(); }, notify: text => { status.textContent = text; },
    isOpen: () => dialog.open };
}
