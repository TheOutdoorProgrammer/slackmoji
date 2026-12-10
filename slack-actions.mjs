export function createSlackThunkFinder() {
  let moduleCache;
  const found = new Map();

  return function findThunk(name, matches = () => true) {
    if (found.has(name)) return found.get(name);
    const chunks = globalThis.rspackChunkGantryV2;
    if (!moduleCache && chunks?.push && chunks.push !== Array.prototype.push) {
      // Discover native actions by metadata rather than build-specific module IDs.
      try { chunks.push([[`slackmoji-actions-${Date.now()}`], {}, loader => { moduleCache = loader.c; }]); }
      catch { return; }
    }
    for (const module of Object.values(moduleCache || {})) {
      try {
        for (const action of Object.values(module?.exports || {})) {
          if (typeof action !== 'function' || !action.isThunkCreator || action.meta?.name !== name || !matches(action)) continue;
          found.set(name, action);
          return action;
        }
      } catch { continue; }
    }
  };
}
