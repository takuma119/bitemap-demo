/**
 * Regression test for `places.edit`: a close vote sent together with another
 * field change must stay open while the close threshold is not reached.
 */
import { afterAll, describe, expect, it } from 'vitest';

import {
  MON_NOW,
  TOWN_CENTER,
  addUser,
  callerFor,
  closeHandles,
  insertPlace,
  newDb,
} from '../trpc/routers/places-contrib.fixture';

afterAll(closeHandles);

describe('places.edit close votes beside another field', () => {
  it('keeps the first close vote open when only the name applied', async () => {
    const h = newDb({ mock: false });
    const firstVoter = addUser(h);
    const secondVoter = addUser(h);
    const id = insertPlace(h, { name: '既有店', ...TOWN_CENTER });

    const first = await callerFor(h, firstVoter, MON_NOW + 1000).places.edit({
      id,
      changes: { name: 'new name', status: 'closed' },
    });
    expect(first).toEqual({ applied: ['name'], held: false, closeVotes: 1 });
    expect((await callerFor(h, firstVoter).places.get({ id })).status).toBe('active');

    const second = await callerFor(h, secondVoter, MON_NOW + 2000).places.edit({
      id,
      changes: { status: 'closed' },
    });
    expect(second).toEqual({ applied: ['status'], held: false, closeVotes: 2 });
    expect((await callerFor(h, firstVoter).places.get({ id })).status).toBe('closed');
  });
});
