import type { PhotoErrorCode } from '@bitemap/shared';

export class PhotoError extends Error {
  constructor(public readonly code: PhotoErrorCode) {
    super(code);
    this.name = 'PhotoError';
  }
}
