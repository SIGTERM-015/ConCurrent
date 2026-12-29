import { expect, it } from 'vitest';
import { HUB_MODELS } from '@concurrent/core';
import { kindOf } from './Pair';

const seven = (first: Parameters<typeof kindOf>[0]) => [0, 1, 2, 3, 4, 5, 6].map((tries) => kindOf(first, tries));

it('tries the kind that it should be twice, then each other one, and then starts again', () => {
  expect(seven('caixianlin')).toEqual(['caixianlin', 'caixianlin', 'petrainer998dr', 'petrainer', 'wellturnt330', 'd80', 'caixianlin']);
  expect(seven('petrainer')).toEqual(['petrainer', 'petrainer', 'caixianlin', 'petrainer998dr', 'wellturnt330', 'd80', 'petrainer']);
});

it('tries no D80 on a hub of this server, which does not take it', () => {
  expect([0, 1, 2, 3, 4, 5].map((tries) => kindOf('petrainer', tries, HUB_MODELS))).toEqual(['petrainer', 'petrainer', 'caixianlin', 'petrainer998dr', 'wellturnt330', 'petrainer']);
});
