import { stripVTControlCharacters as plain } from 'node:util';
import { CODE_ALPHABET } from '@concurrent/core';
import { grant } from './faults.mjs';
import { base } from './worker.mjs';

/** A code is as good without its dashes, and half of one is half of the way. */
export const saysCode = (text, code) => [code, code.replaceAll('-', ''), code.slice(0, 9), code.slice(5)].some((part) => text.toUpperCase().includes(part));
const four = () => Array.from({ length: 4 }, () => CODE_ALPHABET[Math.floor(Math.random() * 32)]).join('');

/** What the tests of the codes of links and keys share. `b` is what `setup` gives. */
export function codesIn(b) {
  /** Every row of every table, what each device session keeps, and the log, without the addresses that were asked for: the one of a link has its code. */
  async function stored(...devices) {
    const { w, db } = b;
    const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'").all();
    const rows = await Promise.all(results.map(async ({ name }) => [name, (await db.prepare(`SELECT * FROM "${name}"`).all()).results]));
    const sessions = await Promise.all(devices.map(async (kept) => (await w.faults({ kept })).kept));
    return JSON.stringify([rows, sessions, w.log.filter((line) => !/^\[mf:\w+\] (?:GET|POST|PUT|PATCH|DELETE) \//.test(plain(line)))]);
  }
  /** One that a release before wrote: its id is its code. */
  async function old(f, input, db = b.db) {
    const code = [four(), four(), four()].join('-');
    await db.prepare('INSERT INTO invitations(id,spaceId,payload) VALUES (?,?,?)').bind(code, f.space.split('/').pop(), JSON.stringify({ devices: [f.id], grant, ...input })).run();
    return code;
  }
  const status = async (path, who, method) => (await b.call(path, who, method)).status;
  const preview = async (code) => (await b.w.mf.dispatchFetch(base + '/invitations/' + code)).status;
  return { stored, old, status, preview };
}
