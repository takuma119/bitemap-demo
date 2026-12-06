import { Converter } from 'opencc-js';
import { describe, expect, it } from 'vitest';

/** §14 search converts Simplified input to Traditional before matching. */
describe('opencc-js Simplified → Traditional', () => {
  const toTraditional = Converter({ from: 'cn', to: 'tw' });

  it('maps 拉面 to 拉麵', () => {
    expect(toTraditional('拉面')).toBe('拉麵');
  });

  it('maps 牛肉面 to 牛肉麵', () => {
    expect(toTraditional('牛肉面')).toBe('牛肉麵');
  });
});
