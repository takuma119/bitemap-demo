export interface ProcessedPhoto {
  data: Buffer;
  width: number;
  height: number;
}

export function processPhoto(input: Buffer): Promise<ProcessedPhoto> {
  void input;
  return Promise.reject(new Error('not implemented: processPhoto'));
}
