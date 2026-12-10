export function createAutoOrganizer(model, adapter, onChange) {
  const workers = new Set();
  let running = false, rerun = false, stopped = false, patternBlocked = false, retryTimer, issue = '', moved = 0;

  function matchChannels(channels, rules) {
    if (!channels.length || !rules.length) return Promise.resolve([]);
    // A user-entered expression must never block Slack's renderer thread.
    function matchInWorker() {
      self.onmessage = ({ data: { channels, patterns } }) => {
        const regexes = patterns.map(pattern => new RegExp(`^(?:${pattern})$`, 'u'));
        self.postMessage(channels.map(channel => regexes.findIndex(regex => regex.test(channel.name))));
      };
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(new Blob([`(${matchInWorker.toString()})()`], { type: 'text/javascript' }));
      let worker, timeout;
      function finish(error, indices) {
        clearTimeout(timeout);
        worker?.terminate();
        URL.revokeObjectURL(url);
        workers.delete(finish);
        if (error) reject(new Error(error));
        else resolve(channels.flatMap((channel, index) => indices[index] < 0 ? [] : [{ channel, rule: rules[indices[index]] }]));
      }
      try {
        worker = new Worker(url);
        workers.add(finish);
        worker.onmessage = ({ data }) => finish(null, data);
        worker.onerror = event => { event.preventDefault(); finish('Could not check the auto-organize patterns.'); };
        timeout = setTimeout(() => finish('A regular expression took too long. Simplify your patterns.'), 1500);
        worker.postMessage({ channels: channels.map(({ name }) => ({ name })), patterns: rules.map(rule => rule.pattern) });
      } catch { finish('Could not start the auto-organize matcher.'); }
    });
  }

  function currentRules() {
    const sections = new Set(model.snapshot().sections.filter(section => section.custom).map(section => section.id));
    return model.autoRules().filter(rule => sections.has(rule.sectionId));
  }

  const sameRule = (a, b) => a.pattern === b.pattern && a.sectionId === b.sectionId && a.emoji === b.emoji;

  async function refresh() {
    if (stopped || patternBlocked || retryTimer) return;
    if (running) { rerun = true; return; }
    if (!adapter.canAutoMove()) return;
    const pending = model.autoCandidates(true);
    if (!pending.length) return;
    running = true;
    try {
      const rules = currentRules();
      const waiting = pending.filter(channel => model.autoMove(channel.id) === true);
      const matches = await matchChannels(waiting, rules);
      if (stopped) return;
      if (JSON.stringify(rules) !== JSON.stringify(currentRules())) return;
      const proposed = new Map(matches.map(({ channel, rule }) => [channel.id, rule]));
      for (const channel of waiting) {
        if (model.autoMove(channel.id) !== true) continue;
        const latest = model.snapshot().channels.find(item => item.id === channel.id);
        if (latest?.name === channel.name) model.setAutoMove(channel.id, proposed.get(channel.id));
      }
      onChange();
      for (const current of model.autoCandidates(true)) {
        if (stopped || !adapter.canAutoMove()) break;
        const intent = model.autoMove(current.id);
        if (!intent || intent === true) continue;
        if (current.sectionId !== intent.sectionId) {
          if (!currentRules().some(rule => sameRule(rule, intent))) {
            model.setAutoMove(current.id, null);
            continue;
          }
          await adapter.move(current.id, intent.sectionId, { automatic: true });
        }
        if (stopped) break;
        const updated = adapter.snapshot().channels.find(channel => channel.id === current.id);
        if (updated?.member === true && updated.sectionId === intent.sectionId && !model.binding(current.id)) {
          model.assign(current.id, intent.sectionId, intent.emoji, true);
          moved++;
          adapter.refresh();
        }
      }
      issue = '';
    } catch (error) {
      if (stopped) return;
      patternBlocked = error?.message?.startsWith('A regular expression') === true;
      issue = patternBlocked ? error.message : 'Auto-organize is waiting to retry.';
      if (!patternBlocked) retryTimer = setTimeout(() => { retryTimer = undefined; void refresh(); }, 30000);
    } finally {
      running = false;
      if (!stopped) onChange();
      if (rerun) {
        rerun = false;
        void refresh();
      }
    }
  }

  return {
    refresh,
    async preview() {
      const matches = await matchChannels(model.autoCandidates(), currentRules());
      return matches.sort((a, b) => a.channel.name.localeCompare(b.channel.name));
    },
    apply(matches) {
      if (stopped) return 0;
      const current = new Map(model.autoCandidates().map(channel => [channel.id, channel]));
      const rules = currentRules();
      let queued = 0;
      for (const { channel, rule } of matches) {
        if (current.get(channel.id)?.name !== channel.name || !rules.some(active => sameRule(active, rule))) continue;
        model.setAutoMove(channel.id, rule);
        queued++;
      }
      onChange();
      void refresh();
      return queued;
    },
    rulesChanged() {
      clearTimeout(retryTimer);
      retryTimer = undefined;
      patternBlocked = false;
      issue = '';
      if (running) rerun = true;
      else void refresh();
    },
    status: () => ({ pending: model.autoCandidates(true).length, moved, issue }),
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      for (const finish of workers) finish('Auto-organize stopped.');
    },
  };
}
