#!/usr/bin/env node
import { readFile, mkdir, open, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { spawn, execFileSync } from 'node:child_process';
import { createModel } from './model.mjs';
import { createAdapter } from './adapter.mjs';
import { createEditor } from './editor.mjs';
import { createThreadAttention } from './thread-attention.mjs';
import { createSlackThunkFinder } from './slack-actions.mjs';
import { createAutoOrganizer } from './auto-organize.mjs';
import { installOverlay } from './runtime.mjs';
import { allowedTarget } from './targets.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const css = await readFile(join(root, 'editor.css'), 'utf8');
const port = 9237;
const base = `http://127.0.0.1:${port}`;
const stateDir = join(homedir(), 'Library', 'Application Support', 'slackmoji');
const pidPath = join(stateDir, 'watch.pid');
const enableRequestPath = join(stateDir, 'enable-next-launch');
const enableExpression = `(()=>{const id=location.pathname.match(/^\\/client\\/(T[A-Z0-9]+)(?:\\/|$)/)?.[1];if(id)localStorage.removeItem('slackmoji.v1.'+id+'.disabled');})()`;
const source = `(${installOverlay.toString()})({
  createModel: ${createModel.toString()}, createAdapter: ${createAdapter.toString()}, createEditor: ${createEditor.toString()},
  createThreadAttention: ${createThreadAttention.toString()}, createSlackThunkFinder: ${createSlackThunkFinder.toString()},
  createAutoOrganizer: ${createAutoOrganizer.toString()}, css: ${JSON.stringify(css)},
})`;
const startup = `(()=>{let attempts=0;const timer=setInterval(()=>{if(++attempts>120){clearInterval(timer);return;}if(document.querySelector('[role="tree"][aria-label="Channels and direct messages"]')){const result=${source};if(result.active||result.disabled||result.skipped)clearInterval(timer);}},500);})();`;
const log = (event, extra = {}) => console.log(JSON.stringify({ time: new Date().toISOString(), event, ...extra }));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function targets() {
  const listeners = execFileSync('lsof', ['-nP', '-a', `-iTCP:${port}`, '-sTCP:LISTEN', '-F', 'cn'], { encoding: 'utf8' });
  let owner;
  for (const line of listeners.trim().split('\n')) {
    if (line.startsWith('c')) owner = line.slice(1);
    if (line.startsWith('n') && (owner !== 'Slack' || ![`127.0.0.1:${port}`, `[::1]:${port}`].includes(line.slice(1)))) {
      throw new Error('Port 9237 must belong to Slack and listen only on loopback.');
    }
  }
  const result = await fetch(`${base}/json/list`, { signal: AbortSignal.timeout(2500), redirect: 'error' });
  if (!result.ok) throw new Error('Slack debugger did not return its target list.');
  return (await result.json()).filter(target => allowedTarget(target, port));
}
async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error('Debugger connection timed out.')); }, 4000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Debugger connection failed.')); }, { once: true });
  });
  let counter = 0;
  const pending = new Map();
  ws.addEventListener('message', event => {
    const result = JSON.parse(String(event.data));
    const entry = pending.get(result.id); if (!entry) return;
    pending.delete(result.id); clearTimeout(entry.timer);
    if (result.error) entry.reject(new Error(`Debugger rejected ${entry.method}.`)); else entry.resolve(result.result);
  });
  ws.addEventListener('close', () => {
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('Slack closed its debugger connection.')); }
    pending.clear();
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++counter;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out.`)); }, 12000);
    pending.set(id, { resolve, reject, timer, method }); ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close(), evaluate: async expression => {
    const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error('Overlay script failed in Slack. Native sidebar remains available.');
    return result.result?.value;
  } };
}
async function eachTarget(action) {
  const list = await targets(); if (!list.length) throw new Error('Open a Slack workspace first.');
  for (const target of list) {
    const client = await connect(target);
    try { await action(client, target); } finally { client.close(); }
  }
}
async function watch() {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  if (await watcherPID()) return;
  await unlink(pidPath).catch(() => {});
  try { await writeFile(pidPath, String(process.pid), { mode: 0o600, flag: 'wx' }); }
  catch (error) { if (error.code === 'EEXIST') return; throw error; }
  let stopped = false, lastState = '';
  const clients = new Map();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopped = true; });
  try {
    while (!stopped) {
      try {
        const list = await targets(), alive = new Set(list.map(t => t.id));
        const enableRequested = await readFile(enableRequestPath, 'utf8').catch(() => '') === 'enable';
        for (const [id, client] of clients) if (!alive.has(id)) { client.close(); clients.delete(id); }
        for (const target of list) {
          let client = clients.get(target.id);
          if (!client) {
            client = await connect(target); clients.set(target.id, client);
            await client.call('Page.addScriptToEvaluateOnNewDocument', { source: startup });
          }
          try {
            if (enableRequested) await client.evaluate(enableExpression);
            const result = await client.evaluate(source);
            const state = JSON.stringify(result);
            if (state !== lastState) { log('overlay_status', result); lastState = state; }
          } catch (error) { client.close(); clients.delete(target.id); throw error; }
        }
        if (enableRequested && list.length) await unlink(enableRequestPath).catch(() => {});
      } catch {
        if (lastState !== 'waiting') { log('waiting_for_slack'); lastState = 'waiting'; }
      }
      await sleep(3000);
    }
  } finally {
    for (const client of clients.values()) client.close();
    if (Number(await readFile(pidPath, 'utf8').catch(() => '')) === process.pid) await unlink(pidPath).catch(() => {});
  }
}
async function watcherPID() {
  try {
    const pid = Number(await readFile(pidPath, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid <= 1) return;
    const command = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (command === `${process.execPath} ${fileURLToPath(import.meta.url)} watch`) return pid;
  } catch {}
}
async function stopWatcher() {
  const pid = await watcherPID(); if (!pid) return;
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 50; i++) {
    if (!(await watcherPID())) return;
    await sleep(100);
  }
  throw new Error('Watcher is still stopping. Try again shortly.');
}
async function ensureWatcher() {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  if (await watcherPID()) return;
  const output = await open(join(stateDir, 'watch.log'), 'a', 0o600);
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'watch'], {
    detached: true, stdio: ['ignore', output.fd, output.fd],
  });
  child.unref(); await output.close();
}
async function reopenSlack(args = []) {
  execFileSync('osascript', ['-e', 'tell application "Slack" to quit']);
  for (let i = 0; i < 40; i++) {
    let running = false;
    try { execFileSync('pgrep', ['-x', 'Slack'], { stdio: 'ignore' }); running = true; } catch {}
    if (!running) { execFileSync('open', ['-a', '/Applications/Slack.app', ...(args.length ? ['--args', ...args] : [])]); return; }
    await sleep(250);
  }
  throw new Error('Slack did not finish quitting. Close it normally, then retry.');
}
const command = process.argv[2] || 'help';
try {
  if (command === 'watch') await watch();
  else if (command === 'prepare') {
    await mkdir(stateDir, { recursive: true, mode: 0o700 });
    await writeFile(enableRequestPath, 'enable', { mode: 0o600 });
    await ensureWatcher();
    log('dock_launch_prepared');
  }
  else if (command === 'start') {
    if (process.platform !== 'darwin') throw new Error('Slack desktop launcher currently supports macOS.');
    try { await targets(); } catch {
      await reopenSlack(['--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${port}`]);
      let ready = false;
      for (let i = 0; i < 30; i++) { try { ready = (await targets()).length > 0; } catch {} if (ready) break; await sleep(500); }
      if (!ready) throw new Error('Slack debugger did not start. No security controls were changed.');
    }
    await eachTarget(async client => {
      await client.evaluate(enableExpression);
      log('overlay_status', await client.evaluate(source));
    });
    await ensureWatcher();
  } else if (command === 'reload') {
    await stopWatcher();
    await eachTarget(async client => {
      await client.evaluate('globalThis.__slackmoji?.disable(false)');
      await client.evaluate(enableExpression);
      log('overlay_status', await client.evaluate(source));
    });
    await ensureWatcher();
  } else if (command === 'enable') {
    await eachTarget(async client => {
      await client.evaluate(enableExpression);
      log('overlay_status', await client.evaluate(source));
    });
    await ensureWatcher();
  } else if (command === 'status') {
    await eachTarget(async client => log('overlay_status', await client.evaluate('globalThis.__slackmoji?.status() || {active:false}')));
  } else if (command === 'disable') {
    await eachTarget(async client => { await client.evaluate('globalThis.__slackmoji?.disable()'); log('overlay_disabled'); });
  } else if (command === 'stop') {
    await stopWatcher();
    await eachTarget(async client => { await client.evaluate('globalThis.__slackmoji?.disable()'); }).catch(() => {});
    await reopenSlack(); log('normal_slack_restored');
  } else if (command === 'bundle') console.log(source);
  else console.log('slackmoji start | status | disable | enable | reload | stop\nstart: reopen Slack with local debugging and load the overlay\nreload: load updated overlay code\nstop: disable the overlay and reopen Slack normally');
} catch (error) { console.error(error.message); process.exitCode = 1; }
