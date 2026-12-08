export function workspaceFromURL(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['app.slack.com', 'app.slack-gov.com'].includes(url.hostname) ||
        url.port || url.username || url.password) return;
    return url.pathname.match(/^\/client\/(T[A-Z0-9]+)(?:\/|$)/)?.[1];
  } catch { return; }
}

export function allowedTarget(target, port = 9237) {
  try {
    const socket = new URL(target.webSocketDebuggerUrl);
    return target.type === 'page' && Boolean(workspaceFromURL(target.url)) &&
      socket.protocol === 'ws:' && ['127.0.0.1', 'localhost'].includes(socket.hostname) &&
      socket.port === String(port) && !socket.username && !socket.password;
  } catch { return false; }
}
