import { describe, expect, it } from 'vitest';

import { blockListOutput, reportCreateInput, reportTargetKind, reportReason } from './safety-api';

const ID = '01901234-5678-7abc-8def-0123456789ab';

describe('safety api schemas', () => {
  it('matches the reports table reason and target lists', () => {
    expect(reportReason.options).toEqual([
      'harass',
      'scam',
      'inappropriate',
      'impersonation',
      'other',
    ]);
    expect(reportTargetKind.options).toEqual([
      'user',
      'message',
      'meal',
      'place',
      'comment',
      'photo',
    ]);
  });

  it('parses a report with an optional note', () => {
    const report = {
      targetKind: 'message' as const,
      targetId: 'm1',
      targetUserId: ID,
      reason: 'harass' as const,
      note: '  一直傳訊息  ',
    };
    expect(reportCreateInput.parse(report)).toEqual({ ...report, note: '一直傳訊息' });
    expect(
      reportCreateInput.parse({ targetKind: 'place', targetId: ID, reason: 'other' }),
    ).not.toHaveProperty('targetUserId');
    expect(reportCreateInput.safeParse({ ...report, note: 'x'.repeat(201) }).success).toBe(false);
    expect(reportCreateInput.safeParse({ ...report, reason: 'spam' }).success).toBe(false);
  });

  it('round-trips the block list', () => {
    const list = {
      items: [
        { userId: ID, displayName: '阿哲', species: 'pig', colour: 'orig', blockedAt: 1_800 },
      ],
    };
    expect(blockListOutput.parse(list)).toEqual(list);
  });
});
