/**
 * Client-side 成局團照 (group photo) PNG generator and seat layout helper (`screens.md` chengju).
 *
 * Reads all colours from CSS custom properties on `document.documentElement`
 * (never raw hex), serializes each creature SVG directly via `creatureParts`
 * (zero network fetches), and waits for `document.fonts.ready`.
 */
import {
  creatureParts,
  type AccKey,
  type ColourKey,
  type HatKey,
  type SpeciesKey,
} from '@bitemap/shared';

export const CHENGJU_IMAGE_SIZE = 1080;
export const CHENGJU_SEAT_RADIUS = 96;
export const CHENGJU_MAX_SEATS = 6;

export interface SeatPosition {
  readonly x: number;
  readonly y: number;
  readonly angleDeg: number;
}

/**
 * Polar seat positions around the round table: `n` seats (capped at 6),
 * evenly spaced by `360 / n` degrees starting at `-90°` (top).
 */
export function seatPositions(count: number, radius: number = CHENGJU_SEAT_RADIUS): SeatPosition[] {
  const n = Math.min(Math.max(0, Math.floor(count)), CHENGJU_MAX_SEATS);
  if (n === 0) return [];
  const step = 360 / n;
  const out: SeatPosition[] = [];
  for (let i = 0; i < n; i += 1) {
    const angleDeg = -90 + i * step;
    const rad = (angleDeg * Math.PI) / 180;
    out.push({
      x: Math.cos(rad) * radius,
      y: Math.sin(rad) * radius,
      angleDeg,
    });
  }
  return out;
}

export interface ChengjuSeatMember {
  readonly name: string;
  readonly species: SpeciesKey;
  readonly colour: ColourKey;
  readonly hat?: HatKey | null;
  readonly acc?: AccKey | null;
}

export interface ChengjuImageInput {
  readonly placeName: string;
  readonly meetAt: number;
  readonly seats: readonly ChengjuSeatMember[];
}

export function formatChengjuDate(ms: number): { display: string; fileStamp: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return { display: `${y}/${m}/${d}`, fileStamp: `${y}${m}${d}` };
}

function readToken(style: CSSStyleDeclaration, name: string): string {
  return style.getPropertyValue(name).trim() || 'currentColor';
}

function creatureSvgDataUrl(member: ChengjuSeatMember, prefix: string): string {
  const parts = creatureParts(
    {
      species: member.species,
      colour: member.colour,
      hat: member.hat ?? null,
      acc: member.acc ?? null,
    },
    prefix,
  );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${parts.viewBox}" width="160" height="160">${parts.inner}</svg>`;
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
        else reject(new Error('Failed to encode chengju PNG'));
      }, 'image/png');
      return;
    }
    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] ?? '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    resolve(new Blob([bytes], { type: 'image/png' }));
  });
}

export async function renderChengjuImage(input: ChengjuImageInput): Promise<Blob> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    await document.fonts.ready;
  }

  const canvas = document.createElement('canvas');
  canvas.width = CHENGJU_IMAGE_SIZE;
  canvas.height = CHENGJU_IMAGE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const style = getComputedStyle(document.documentElement);
  const bg = readToken(style, '--c-bg');
  const card = readToken(style, '--c-card');
  const inset = readToken(style, '--c-inset');
  const line = readToken(style, '--c-line');
  const coralSoft = readToken(style, '--c-coral-soft');
  const butterSoft = readToken(style, '--c-butter-soft');
  const coralHi = readToken(style, '--c-coral-hi');
  const butter = readToken(style, '--c-butter');
  const leaf = readToken(style, '--c-leaf');
  const leafText = readToken(style, '--c-leaf-text');
  const ink = readToken(style, '--c-ink');
  const ink2 = readToken(style, '--c-ink-2');
  const fontDisp = readToken(style, '--f-disp');
  const fontBody = readToken(style, '--f-body');

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, CHENGJU_IMAGE_SIZE, CHENGJU_IMAGE_SIZE);
  grad.addColorStop(0, coralSoft);
  grad.addColorStop(0.55, bg);
  grad.addColorStop(1, butterSoft);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, CHENGJU_IMAGE_SIZE, CHENGJU_IMAGE_SIZE);

  // Inner card surface
  ctx.fillStyle = card;
  ctx.fillRect(64, 64, CHENGJU_IMAGE_SIZE - 128, CHENGJU_IMAGE_SIZE - 128);

  // Header
  const cx = CHENGJU_IMAGE_SIZE / 2;
  ctx.textAlign = 'center';
  ctx.fillStyle = ink;
  ctx.font = `700 58px ${fontDisp}`;
  ctx.fillText('成局！', cx, 165);

  const { display: dateDisplay } = formatChengjuDate(input.meetAt);
  ctx.fillStyle = ink2;
  ctx.font = `600 32px ${fontBody}`;
  ctx.fillText(`${input.placeName} · ${dateDisplay}`, cx, 220);

  // Round table
  const tableCy = 550;
  const tableR = 176;
  ctx.beginPath();
  ctx.arc(cx, tableCy, tableR, 0, Math.PI * 2);
  ctx.fillStyle = inset;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = line;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, tableCy, 120, 0, Math.PI * 2);
  ctx.fillStyle = card;
  ctx.fill();

  const plateColours = [coralHi, butter, leaf, leafText, coralSoft];
  for (let i = 0; i < 5; i += 1) {
    const rad = ((-90 + i * 72) * Math.PI) / 180;
    const px = cx + Math.cos(rad) * 96;
    const py = tableCy + Math.sin(rad) * 96;
    ctx.beginPath();
    ctx.arc(px, py, 26, 0, Math.PI * 2);
    ctx.fillStyle = card;
    ctx.fill();
    ctx.strokeStyle = line;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, 10, 0, Math.PI * 2);
    ctx.fillStyle = plateColours[i % plateColours.length] ?? coralHi;
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(cx, tableCy, 28, 0, Math.PI * 2);
  ctx.fillStyle = card;
  ctx.fill();
  ctx.strokeStyle = line;
  ctx.stroke();

  // Arrived creatures around the table (up to 6)
  const visibleSeats = input.seats.slice(0, CHENGJU_MAX_SEATS);
  const positions = seatPositions(visibleSeats.length, 236);
  const images = await Promise.all(
    visibleSeats.map((member, index) => loadImage(creatureSvgDataUrl(member, `cj-${index}`))),
  );

  for (let i = 0; i < visibleSeats.length; i += 1) {
    const member = visibleSeats[i];
    const pos = positions[i];
    if (member === undefined || pos === undefined) continue;
    const sx = cx + pos.x;
    const sy = tableCy + pos.y;
    const img = images[i];
    if (img) {
      ctx.drawImage(img, sx - 58, sy - 68, 116, 116);
    }
    ctx.fillStyle = ink;
    ctx.font = `600 26px ${fontBody}`;
    ctx.fillText(`${member.name} ✓`, sx, sy + 72);
  }

  // Wordmark
  ctx.fillStyle = ink2;
  ctx.font = `700 30px ${fontDisp}`;
  ctx.fillText('BiteMap', cx, 965);

  return canvasToPngBlob(canvas);
}

function downloadBlob(blob: Blob, filename: string): void {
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

export async function saveChengjuImage(
  blob: Blob,
  fileStamp: string,
): Promise<'shared' | 'downloaded'> {
  const filename = `bitemap-chengju-${fileStamp}.png`;
  const file = new File([blob], filename, { type: 'image/png' });
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({ files: [file], title: 'BiteMap 成局團照' });
    return 'shared';
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

export async function shareChengjuImage(
  blob: Blob,
  fileStamp: string,
  placeName: string,
): Promise<'shared' | 'downloaded'> {
  const filename = `bitemap-chengju-${fileStamp}.png`;
  const file = new File([blob], filename, { type: 'image/png' });
  const text = `一起在 ${placeName} 成局！`;
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.canShare === 'function' &&
    typeof navigator.share === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    await navigator.share({ files: [file], title: 'BiteMap 成局', text });
    return 'shared';
  }
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    await navigator.share({ title: 'BiteMap 成局', text, url: window.location.href });
    return 'shared';
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
