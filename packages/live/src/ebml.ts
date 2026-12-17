export interface EbmlHeader {
  id: number;
  sizeOffset: number;
  payload: number;
  size: number | null;
}

function vintLength(first: number, max: number): number {
  for (let length = 1; length <= max; length++) {
    if (first & (0x100 >> length)) return length;
  }
  throw new Error('Invalid EBML header');
}

/** Read an element header without inspecting its payload. An unknown size is represented by null. */
export function readEbmlHeader(data: Uint8Array, offset: number): EbmlHeader | undefined {
  if (offset >= data.length) return;
  const idBytes = vintLength(data[offset], 4);
  const sizeOffset = offset + idBytes;
  if (sizeOffset >= data.length) return;
  let id = 0;
  for (let i = offset; i < sizeOffset; i++) id = id * 256 + data[i];

  const sizeBytes = vintLength(data[sizeOffset], 8);
  const payload = sizeOffset + sizeBytes;
  if (payload > data.length) return;
  const mask = (0x100 >> sizeBytes) - 1;
  let size = data[sizeOffset] & mask;
  let unknown = size === mask;
  for (let i = sizeOffset + 1; i < payload; i++) {
    size = size * 256 + data[i];
    unknown &&= data[i] === 255;
  }
  if (!unknown && !Number.isSafeInteger(size)) throw new Error('EBML size exceeds supported range');
  return { id, sizeOffset, payload, size: unknown ? null : size };
}
