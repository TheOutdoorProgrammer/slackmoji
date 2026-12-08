import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedTarget, workspaceFromURL } from '../targets.mjs';

const target = { type: 'page', url: 'https://app.slack.com/client/T1/C1', webSocketDebuggerUrl: 'ws://127.0.0.1:9237/devtools/page/example' };
test('supports workspace roots, channels, and multiple workspace identities', () => {
  for (const url of ['https://app.slack.com/client/T1', 'https://app.slack.com/client/T1/',
    'https://app.slack.com/client/T2/C2', 'https://app.slack-gov.com/client/T3/C3']) {
    assert.ok(workspaceFromURL(url));
    assert.equal(allowedTarget({ ...target, url }), true);
  }
});
test('rejects non-Slack origins, malformed workspace paths, and nonlocal debugging sockets', () => {
  for (const url of ['https://app.slack.com.evil.example/client/T1', 'http://app.slack.com/client/T1',
    'https://app.slack.com:8443/client/T1', 'https://user@app.slack.com/client/T1',
    'https://app.slack.com/client/T1extra', 'https://app.slack.com/client/', 'invalid']) {
    assert.equal(allowedTarget({ ...target, url }), false);
  }
  for (const webSocketDebuggerUrl of ['ws://192.0.2.1:9237/devtools/page/example',
    'ws://127.0.0.1:9222/devtools/page/example', 'ws://user@127.0.0.1:9237/devtools/page/example']) {
    assert.equal(allowedTarget({ ...target, webSocketDebuggerUrl }), false);
  }
  assert.equal(allowedTarget({ ...target, type: 'service_worker' }), false);
});
