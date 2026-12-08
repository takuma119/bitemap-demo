/**
 * Client-side 月食記 (monthly food recap) PNG generator (`screens.md` bitecard).
 *
 * Reads all colours from CSS custom properties on `document.documentElement`
 * (never raw hex), serializes the equipped creature SVG directly via
 * `creatureParts` (no network fetch), and waits for `document.fonts.ready`.
 */
import {
  CUISINES,
  creatureParts,
  type AccKey,
  type ColourKey,
  type CuisineKey,
  type HatKey,
  type MeMonthRecapOutput,
  type SpeciesKey,
} from '@bitemap/shared';

export const RECAP_WIDTH = 1080;
export const RECAP_HEIGHT = 1350;

export interface RecapCreature {
  readonly species: SpeciesKey;
  readonly colour: ColourKey;
  readonly hat?: HatKey | null;
  readonly acc?: AccKey | null;
}

function readToken(style: CSSStyleDeclaration, name: string): string {
  return style.getPropertyValue(name).trim() || 'currentColor';
}

function formatRecapTitle(month: string): string {
  const [year, m] = month.split('-');
  const monthNum = Number.parseInt(m ?? '1', 10);
  return `${year} 年 ${monthNum} 月 月食記`;
}

function cuisineLabel(key: CuisineKey): string {
  return CUISINES.find((c) => c.key === key)?.zh ?? key;
}

function creatureSvgDataUrl(creature: RecapCreature): string {
  const parts = creatureParts(
    {
      species: creature.species,
      colour: creature.colour,
      hat: creature.hat ?? null,
      acc: creature.acc ?? null,
    },
    'recap',
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${parts.viewBox}" width="320" height="320">${parts.inner}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode recap PNG'));
      }, 'image/png');
      return;
    }
    // Fallback for environments without `toBlob`.
    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] ?? '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    resolve(new Blob([bytes], { type: 'image/png' }));
  });
}

export async function renderMonthRecapImage(
  recap: MeMonthRecapOutput,
  creature: RecapCreature,
): Promise<Blob> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    await document.fonts.ready;
  }

  const canvas = document.createElement('canvas');
  canvas.width = RECAP_WIDTH;
  canvas.height = RECAP_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const style = getComputedStyle(document.documentElement);
  const bg = readToken(style, '--c-bg');
  const card = readToken(style, '--c-card');
  const coralSoft = readToken(style, '--c-coral-soft');
  const butterSoft = readToken(style, '--c-butter-soft');
  const butterText = readToken(style, '--c-butter-text');
  const ink = readToken(style, '--c-ink');
  const ink2 = readToken(style, '--c-ink-2');
  const line = readToken(style, '--c-line-2');
  const fontDisp = readToken(style, '--f-disp');
  const fontBody = readToken(style, '--f-body');

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, RECAP_WIDTH, RECAP_HEIGHT);
  grad.addColorStop(0, coralSoft);
  grad.addColorStop(0.55, bg);
  grad.addColorStop(1, butterSoft);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, RECAP_WIDTH, RECAP_HEIGHT);

  // Inner card surface
  ctx.fillStyle = card;
  ctx.fillRect(72, 96, RECAP_WIDTH - 144, RECAP_HEIGHT - 192);

  // Title
  ctx.fillStyle = ink;
  ctx.textAlign = 'center';
  ctx.font = `700 60px ${fontDisp}`;
  ctx.fillText(formatRecapTitle(recap.month), RECAP_WIDTH / 2, 230);

  // Creature illustration (serialized SVG data URL, zero network fetches)
  const creatureImg = await loadImage(creatureSvgDataUrl(creature));
  if (creatureImg) {
    ctx.drawImage(creatureImg, (RECAP_WIDTH - 320) / 2, 290, 320, 320);
  }

  // Stats summary line
  ctx.fillStyle = ink;
  ctx.font = `600 40px ${fontBody}`;
  const statsLine = `印章 ${recap.stamps} · ${recap.places} 家 · 新店 ${recap.newPlaces} · 成局 ${recap.meals}`;
  ctx.fillText(statsLine, RECAP_WIDTH / 2, 720);

  // Divider
  ctx.fillStyle = line;
  ctx.fillRect(140, 780, RECAP_WIDTH - 280, 2);

  // Top cuisine
  ctx.fillStyle = ink2;
  ctx.font = `500 32px ${fontBody}`;
  ctx.fillText('本月最常吃', RECAP_WIDTH / 2, 870);

  ctx.fillStyle = butterText;
  ctx.font = `700 54px ${fontDisp}`;
  const topText = recap.topCuisine ? cuisineLabel(recap.topCuisine.category) : '還沒有';
  ctx.fillText(topText, RECAP_WIDTH / 2, 955);

  // Wordmark
  ctx.fillStyle = ink2;
  ctx.font = `700 34px ${fontDisp}`;
  ctx.fillText('BiteMap', RECAP_WIDTH / 2, 1180);

  return canvasToPngBlob(canvas);
}

export async function shareOrDownloadMonthRecap(blob: Blob, month: string): Promise<void> {
  const filename = `bitemap-${month}.png`;
  const file = new File([blob], filename, { type: 'image/png' });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({ files: [file], title: 'BiteMap 月食記' });
    return;
  }

  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}
