import { copyFile, mkdir, mkdtemp, rename, rm, access, writeFile, readFile, chmod } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';

const root = dirname(fileURLToPath(import.meta.url));
const applications = join(homedir(), 'Applications');
const destination = join(applications, 'Slackmoji.app');
if (process.platform !== 'darwin') throw new Error('This launcher requires macOS.');
if (process.argv.slice(2).some(arg => arg !== '--dock')) throw new Error('Usage: node install-app.mjs [--dock]');
if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22 or newer is required.');
const nodePath = execFileSync('/usr/bin/which', ['node'], { encoding: 'utf8' }).trim();
if (!nodePath.startsWith('/')) throw new Error('Node must have an absolute executable path.');
await access('/Applications/Slack.app/Contents/MacOS/Slack');
await mkdir(applications, { recursive: true });
try {
  await access(destination);
  const plist = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', join(destination, 'Contents/Info.plist')], { encoding: 'utf8' }));
  if (plist.SlackmojiLauncher !== true) throw new Error('Refusing to replace an unrelated app at ' + destination);
} catch (error) { if (error.code !== 'ENOENT') throw error; }
const staging = await mkdtemp(join(applications, '.slackmoji-install-'));
const app = join(staging, 'Slackmoji.app');
try {
  await mkdir(join(app, 'Contents/MacOS'), { recursive: true });
  await mkdir(join(app, 'Contents/Resources'), { recursive: true });
  const plist = join(app, 'Contents/Info.plist');
  await copyFile(join(root, 'macos/Info.plist'), plist);
  for (const [key, value] of Object.entries({ SlackmojiNodePath: nodePath, SlackmojiCLIPath: join(root, 'cli.mjs') })) {
    execFileSync('plutil', ['-insert', key, '-string', value, plist]);
  }
  await copyFile('/Applications/Slack.app/Contents/Resources/electron.icns', join(app, 'Contents/Resources/app.icns'));
  execFileSync('swiftc', ['-O', join(root, 'macos/Launcher.swift'), '-o', join(app, 'Contents/MacOS/SlackmojiLauncher')], { stdio: 'inherit' });
  execFileSync('codesign', ['--force', '--sign', '-', app], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--strict', app], { stdio: 'inherit' });
  const previous = join(staging, 'previous.app');
  let replaced = false;
  try { await rename(destination, previous); replaced = true; } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await rename(app, destination); }
  catch (error) { if (replaced) await rename(previous, destination); throw error; }
  execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', destination]);
  console.log('Installed ' + destination);
  const bin = join(homedir(), 'bin');
  await mkdir(bin, { recursive: true });
  const command = join(bin, 'slackmoji');
  const previousCommand = await readFile(command, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
  if (previousCommand && !previousCommand.startsWith('#!/bin/sh\n# Managed by Slackmoji.\n')) {
    throw new Error('Refusing to replace an unrelated command at ' + command);
  }
  const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
  await writeFile(command, `#!/bin/sh\n# Managed by Slackmoji.\nexec ${quote(nodePath)} ${quote(join(root, 'cli.mjs'))} "$@"\n`, { mode: 0o755 });
  await chmod(command, 0o755);
  console.log('Installed ' + command);
  if (process.argv.includes('--dock')) {
    const backupDirectory = join(homedir(), 'Library/Application Support/slackmoji');
    await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
    const backup = join(backupDirectory, 'dock-before-slackmoji.plist');
    try {
      await writeFile(backup, execFileSync('defaults', ['export', 'com.apple.dock', '-']), { mode: 0o600, flag: 'wx' });
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
    execFileSync('osascript', ['-l', 'JavaScript', join(root, 'macos/pin-dock.js'), destination], { stdio: 'inherit' });
    execFileSync('killall', ['Dock']);
    console.log('Dock backup: ' + backup);
  }
} finally { await rm(staging, { recursive: true, force: true }); }
