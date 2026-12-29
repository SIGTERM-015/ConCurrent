import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { app } from '../src/app.ts';

// Whoever reads the docs finds every route, and none that is gone. The text around them nobody can check.
const root = new URL('../../../', import.meta.url);
const read = (file) => readFileSync(new URL(file, root), 'utf8');
/** `/api/v1/devices/:deviceId`, `/devices/{id}` and `/devices/$DEVICE_ID` are one route. */
const plain = (path) => path.replace(/^\/api\/v1(?=\/)/, '').replace(/:\w+|\{\w+\}|<[^>]+>|\$\w+/g, '{}');
const real = new Map();
for (const { method, path } of app.routes) if (!/\*$/.test(path)) real.set(plain(path), (real.get(plain(path)) ?? new Set()).add(method));
const has = (method, path) => real.get(path)?.has(method) || real.get(path)?.has('ALL');
const named = (text) => [...text.matchAll(/`(GET|POST|PUT|PATCH|DELETE) (?:https:\/\/<[^>]+>)?(\/[^`\s?]*)/g)].map(([, method, path]) => [method, plain(path)]);

it('says every route of the API in docs/developers/api.md', () => {
  const said = new Set(named(read('docs/developers/api.md')).map((route) => route.join(' ')));
  const ours = [...real].flatMap(([path, methods]) => [...methods].map((method) => `${method === 'ALL' ? 'POST' : method} ${path}`));
  // Pages for people, and what the MCP server answers to a wrong method.
  const others = ['GET /', 'GET /privacy', 'GET /terms', 'GET /mcp', 'DELETE /mcp'];
  expect(ours.filter((route) => !said.has(route) && !others.includes(route))).toEqual([]);
});

it('names no route that is gone', () => {
  // Those of PiShock and OpenShock begin with a capital or a number.
  const ours = (path) => /^\/[a-z.]/.test(path);
  const files = execFileSync('git', ['ls-files', 'README.md', 'docs/*.md'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  const gone = files.flatMap((file) => named(read(file)).filter(([method, path]) => ours(path) && !has(method, path)).map((route) => `${file}: ${route.join(' ')}`));
  expect(gone).toEqual([]);
});
