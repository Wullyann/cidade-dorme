import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const here = path => new URL(path, import.meta.url);
const files = ['map.js', 'rules.js', 'game.js', 'worker.js', 'index.html', 'client.js'];
const [map, rules, game, worker, page, client] = await Promise.all(files.map(file => readFile(here(file), 'utf8')));
await Promise.all(['dist/server/', 'dist/.openai/'].map(path => mkdir(here(path), { recursive: true })));
await Promise.all([
  cp(here('drizzle/'), here('dist/drizzle/'), { recursive: true }),
  cp(here('drizzle/'), here('dist/migrations/'), { recursive: true, filter: source => !source.endsWith('meta') }),
  writeFile(here('dist/server/index.js'), [map, rules, game, 'const page = ' + JSON.stringify(page) + ';', 'const client = ' + JSON.stringify(map + '\n' + client) + ';', worker].join('\n'))
]);
await import('./dist/server/index.js');
