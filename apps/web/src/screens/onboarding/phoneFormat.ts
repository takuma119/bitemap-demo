/** Accepts `09xxxxxxxx` or `9xxxxxxxx`, spaces allowed; returns `09xxxxxxxx` or null. */
export function normalizeLocalPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10 && digits.startsWith('09')) return digits;
  if (digits.length === 9 && digits.startsWith('9')) return `0${digits}`;
  return null;
}

/** `0912345678` → `912 345 678` (the prototype's display format). */
export function formatPhone(local: string): string {
  const digits = local.replace(/\D/g, '').replace(/^0/, '');
  // Arbitrary dev inputs (e.g. `testuser`, `5551234`) have no 9-digit shape;
  // fall back to the raw value when there are no digits to show at all.
  if (digits.length !== 9) return digits || local;
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
}
