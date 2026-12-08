import { describe, expect, it } from 'vitest';

import { ARRIVAL_TEXT, ARRIVAL_WINDOW_TOAST, arrivalAction } from './arrival-flow';

describe('arrivalAction', () => {
  it('does nothing else when the claim was accepted', () => {
    expect(arrivalAction({ accepted: true, arrivedAt: 1 })).toEqual({ kind: 'accepted' });
  });

  it('posts 我到了 and opens the confirm sheet when the fix is too far', () => {
    expect(arrivalAction({ accepted: false, reason: 'too_far' })).toEqual({
      kind: 'confirm',
      message: ARRIVAL_TEXT,
    });
  });

  it('treats a missing fix like a far one', () => {
    expect(arrivalAction({ accepted: false, reason: 'no_fix' })).toEqual({
      kind: 'confirm',
      message: ARRIVAL_TEXT,
    });
  });

  it('shows the window toast outside the arrival window', () => {
    expect(arrivalAction({ accepted: false, reason: 'window' })).toEqual({
      kind: 'toast',
      message: ARRIVAL_WINDOW_TOAST,
    });
  });

  it('ignores a claim on a meal that is not decided', () => {
    expect(arrivalAction({ accepted: false, reason: 'not_decided' })).toEqual({ kind: 'ignore' });
  });
});
