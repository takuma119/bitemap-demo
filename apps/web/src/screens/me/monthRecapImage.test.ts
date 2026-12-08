import type { MeMonthRecapOutput } from '@bitemap/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderMonthRecapImage } from './monthRecapImage';

describe('renderMonthRecapImage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws month and stats to canvas, returns a non-empty PNG blob, and makes no network requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const fillTextSpy = vi.fn();

    const fakeCtx = {
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      fillText: fillTextSpy,
      drawImage: vi.fn(),
      fillStyle: '',
      textAlign: 'start',
      font: '',
    };

    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(fakeCtx as unknown as CanvasRenderingContext2D);

    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }));
    });

    // Prevent jsdom Image from hanging on data URL decode.
    vi.stubGlobal(
      'Image',
      class FakeImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => this.onload?.());
        }
      },
    );

    const recap: MeMonthRecapOutput = {
      month: '2026-12',
      stamps: 14,
      places: 9,
      newPlaces: 4,
      topCuisine: { category: 'ramen', count: 5 },
      meals: 3,
    };

    const blob = await renderMonthRecapImage(recap, {
      species: 'pig',
      colour: 'orig',
      hat: 'ramen',
      acc: null,
    });

    expect(getContextSpy).toHaveBeenCalledWith('2d');
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBeGreaterThan(0);

    const drawnTexts = fillTextSpy.mock.calls.map((call) => String(call[0]));
    expect(drawnTexts.some((t) => t.includes('2026 年 12 月'))).toBe(true);
    expect(
      drawnTexts.some(
        (t) =>
          t.includes(`印章 ${recap.stamps}`) &&
          t.includes(`${recap.places} 家`) &&
          t.includes(`新店 ${recap.newPlaces}`) &&
          t.includes(`成局 ${recap.meals}`),
      ),
    ).toBe(true);
    expect(drawnTexts.some((t) => t.includes('拉麵'))).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
