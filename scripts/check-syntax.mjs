import { readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

async function check(directory) {
  for (const file of await readdir(directory, { withFileTypes: true })) {
    if (file.name.startsWith('.') || file.name === 'node_modules') continue;
    const path = join(directory, file.name);
    if (file.isDirectory()) await check(path);
    else if (file.name.endsWith('.mjs') || file.name.endsWith('.js')) execFileSync(process.execPath, ['--check', path], { stdio: 'inherit' });
  }
}
await check('.');
console.log('JavaScript syntax checks passed.');
