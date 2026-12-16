// Minimal zero-dependency ISO/IEC 18004 QR Code encoder (ECC Level L, Versions 1–20).
// Supports Alphanumeric mode (ideal for uppercase LIGHTNING:LNBC1... invoices up to 1,249 chars)
// and UTF-8 Byte mode (up to 858 bytes), rendering crisp inline SVG path data.

const ALPHANUMERIC_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

// [totalCodewords, ecCodewordsPerBlock, group1Blocks, group1DataCodewords, group2Blocks, group2DataCodewords]
const VERSION_EC_L: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
  [0, 0, 0, 0, 0, 0], // placeholder for 1-based indexing
  [26, 7, 1, 19, 0, 0],
  [44, 10, 1, 34, 0, 0],
  [70, 15, 1, 55, 0, 0],
  [100, 20, 1, 80, 0, 0],
  [134, 26, 1, 108, 0, 0],
  [172, 18, 2, 68, 0, 0],
  [196, 20, 2, 78, 0, 0],
  [242, 24, 2, 97, 0, 0],
  [292, 30, 2, 116, 0, 0],
  [346, 18, 2, 68, 2, 69],
  [404, 20, 4, 81, 0, 0],
  [466, 24, 2, 92, 2, 93],
  [532, 26, 4, 107, 0, 0],
  [581, 30, 3, 115, 1, 116],
  [655, 22, 5, 87, 1, 88],
  [733, 24, 5, 98, 1, 99],
  [815, 28, 1, 107, 5, 108],
  [901, 30, 5, 120, 1, 121],
  [991, 28, 3, 113, 4, 114],
  [1085, 28, 3, 107, 5, 108],
];

const ALIGNMENT_CENTERS: ReadonlyArray<readonly number[]> = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
  [6, 26, 48, 70],
  [6, 26, 50, 74],
  [6, 30, 54, 78],
  [6, 30, 56, 82],
  [6, 30, 58, 86],
  [6, 34, 62, 90],
];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j]!;
      next[j + 1] ^= gfMul(poly[j]!, root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i]! ^ res[0]!;
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j += 1) {
        res[j] ^= gfMul(gen[j + 1]!, factor);
      }
    }
  }
  return res;
}

function isAlphanumeric(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (ALPHANUMERIC_CHARS.indexOf(text[i]!) < 0) return false;
  }
  return true;
}

function charCountBits(version: number, alpha: boolean): number {
  if (version <= 9) return alpha ? 9 : 8;
  return alpha ? 11 : 16;
}

function pushBits(bits: number[], value: number, length: number): void {
  for (let i = length - 1; i >= 0; i -= 1) {
    bits.push((value >>> i) & 1);
  }
}

function dataCodewordsForVersion(version: number): number {
  const spec = VERSION_EC_L[version]!;
  return spec[2] * spec[3] + spec[4] * spec[5];
}

function chooseVersion(text: string, alpha: boolean, bytes: Uint8Array): number {
  for (let v = 1; v < VERSION_EC_L.length; v += 1) {
    const capacityBits = dataCodewordsForVersion(v) * 8;
    const headerBits = 4 + charCountBits(v, alpha);
    const payloadBits = alpha
      ? Math.floor(text.length / 2) * 11 + (text.length % 2 === 1 ? 6 : 0)
      : bytes.length * 8;
    if (headerBits + payloadBits <= capacityBits) return v;
  }
  return -1;
}

function encodeCodewords(text: string, version: number, alpha: boolean, bytes: Uint8Array): Uint8Array {
  const dataCapacity = dataCodewordsForVersion(version);
  const bits: number[] = [];
  pushBits(bits, alpha ? 0b0010 : 0b0100, 4);
  pushBits(bits, alpha ? text.length : bytes.length, charCountBits(version, alpha));
  if (alpha) {
    for (let i = 0; i < text.length; i += 2) {
      const a = ALPHANUMERIC_CHARS.indexOf(text[i]!);
      if (i + 1 < text.length) {
        const b = ALPHANUMERIC_CHARS.indexOf(text[i + 1]!);
        pushBits(bits, a * 45 + b, 11);
      } else {
        pushBits(bits, a, 6);
      }
    }
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      pushBits(bits, bytes[i]!, 8);
    }
  }

  const maxBits = dataCapacity * 8;
  const terminator = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminator; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(dataCapacity);
  let byteIndex = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let b = 0; b < 8; b += 1) value = (value << 1) | bits[i + b]!;
    data[byteIndex++] = value;
  }
  let padToggle = 0;
  while (byteIndex < dataCapacity) {
    data[byteIndex++] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }

  const [totalCw, ecPerBlock, g1Count, g1Size, g2Count, g2Size] = VERSION_EC_L[version]!;
  const blocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1Count; i += 1) {
    const block = data.subarray(offset, offset + g1Size);
    blocks.push(block);
    ecBlocks.push(rsRemainder(block, ecPerBlock));
    offset += g1Size;
  }
  for (let i = 0; i < g2Count; i += 1) {
    const block = data.subarray(offset, offset + g2Size);
    blocks.push(block);
    ecBlocks.push(rsRemainder(block, ecPerBlock));
    offset += g2Size;
  }

  const out = new Uint8Array(totalCw);
  let outPos = 0;
  const maxDataLen = Math.max(g1Size, g2Size);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of blocks) {
      if (i < block.length) out[outPos++] = block[i]!;
    }
  }
  for (let i = 0; i < ecPerBlock; i += 1) {
    for (const ec of ecBlocks) {
      out[outPos++] = ec[i]!;
    }
  }
  return out;
}

function formatBits(mask: number): number {
  // ECC Level L = 01
  const data = (0b01 << 3) | mask;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version: number): number {
  let rem = version << 12;
  const poly = 0x1f25;
  for (let i = 17; i >= 12; i -= 1) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 12);
  }
  return (version << 12) | rem;
}

function maskBit(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0;
    case 1: return row % 2 === 0;
    case 2: return col % 3 === 0;
    case 3: return (row + col) % 3 === 0;
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    default: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
  }
}

function buildBaseMatrix(version: number): { size: number; modules: Uint8Array; isFunction: Uint8Array } {
  const size = version * 4 + 17;
  const modules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  const setFn = (r: number, c: number, dark: boolean): void => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    const idx = r * size + c;
    modules[idx] = dark ? 1 : 0;
    isFunction[idx] = 1;
  };

  const drawFinder = (top: number, left: number): void => {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const dist = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
        setFn(top + dy, left + dx, dist !== 2 && dist !== 4);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    setFn(6, i, i % 2 === 0);
    setFn(i, 6, i % 2 === 0);
  }

  const centers = ALIGNMENT_CENTERS[version]!;
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const cr = centers[i]!;
      const cc = centers[j]!;
      const nearCorner =
        (i === 0 && j === 0)
        || (i === 0 && j === centers.length - 1)
        || (i === centers.length - 1 && j === 0);
      if (nearCorner) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          setFn(cr + dy, cc + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // Reserve format info areas and dark module
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      setFn(8, i, false);
      setFn(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i += 1) {
    setFn(8, size - 1 - i, false);
    setFn(size - 1 - i, 8, false);
  }
  setFn(size - 8, 8, true);

  if (version >= 7) {
    const vBits = versionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, bit);
      setFn(b, a, bit);
    }
  }

  return { size, modules, isFunction };
}

function writeFormatInfo(modules: Uint8Array, size: number, mask: number): void {
  const bits = formatBits(mask);
  for (let i = 0; i <= 5; i += 1) modules[i * size + 8] = (bits >>> i) & 1;
  modules[7 * size + 8] = (bits >>> 6) & 1;
  modules[8 * size + 8] = (bits >>> 7) & 1;
  modules[8 * size + 7] = (bits >>> 8) & 1;
  for (let i = 9; i < 15; i += 1) modules[8 * size + (14 - i)] = (bits >>> i) & 1;

  for (let i = 0; i < 8; i += 1) modules[8 * size + (size - 1 - i)] = (bits >>> i) & 1;
  for (let i = 8; i < 15; i += 1) modules[(size - 15 + i) * size + 8] = (bits >>> i) & 1;
  modules[(size - 8) * size + 8] = 1;
}

function placeData(modules: Uint8Array, isFunction: Uint8Array, size: number, codewords: Uint8Array): void {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const col = right - dx;
        const idx = row * size + col;
        if (isFunction[idx]) continue;
        let dark = 0;
        if (bitIdx < totalBits) {
          dark = (codewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1;
          bitIdx += 1;
        }
        modules[idx] = dark;
      }
    }
    upward = !upward;
  }
}

function penaltyScore(modules: Uint8Array, size: number): number {
  let score = 0;
  // Rule 1: adjacent modules in row/col
  for (let r = 0; r < size; r += 1) {
    let runColor = -1;
    let runLen = 0;
    for (let c = 0; c < size; c += 1) {
      const val = modules[r * size + c]!;
      if (val === runColor) {
        runLen += 1;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = val;
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = -1;
    let runLen = 0;
    for (let r = 0; r < size; r += 1) {
      const val = modules[r * size + c]!;
      if (val === runColor) {
        runLen += 1;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = val;
        runLen = 1;
      }
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r * size + c]!;
      if (v === modules[r * size + c + 1] && v === modules[(r + 1) * size + c] && v === modules[(r + 1) * size + c + 1]) {
        score += 3;
      }
    }
  }
  // Rule 4: dark ratio balance
  let darkCount = 0;
  for (let i = 0; i < modules.length; i += 1) darkCount += modules[i]!;
  const k = Math.floor(Math.abs(darkCount * 20 - modules.length * 10) / modules.length);
  score += k * 10;
  return score;
}

export interface QrMatrix {
  version: number;
  size: number;
  modules: Uint8Array;
}

export function encodeQrMatrix(value: string): QrMatrix | null {
  if (!value) return null;
  const alpha = isAlphanumeric(value);
  const bytes = alpha ? new Uint8Array(0) : new TextEncoder().encode(value);
  const version = chooseVersion(value, alpha, bytes);
  if (version < 1) return null;

  const codewords = encodeCodewords(value, version, alpha, bytes);
  const base = buildBaseMatrix(version);
  placeData(base.modules, base.isFunction, base.size, codewords);

  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = base.modules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = base.modules.slice();
    for (let r = 0; r < base.size; r += 1) {
      for (let c = 0; c < base.size; c += 1) {
        const idx = r * base.size + c;
        if (!base.isFunction[idx] && maskBit(mask, r, c)) {
          candidate[idx] ^= 1;
        }
      }
    }
    writeFormatInfo(candidate, base.size, mask);
    const score = penaltyScore(candidate, base.size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  void bestMask;
  return { version, size: base.size, modules: bestModules };
}

export interface QrSvgData {
  viewBox: string;
  size: number;
  path: string;
}

/** Build a compact inline SVG path (`<path d={path} />`) with quiet zone margin. */
export function encodeQrSvgPath(value: string, margin = 3): QrSvgData | null {
  const qr = encodeQrMatrix(value);
  if (!qr) return null;
  const total = qr.size + margin * 2;
  const segments: string[] = [];
  for (let r = 0; r < qr.size; r += 1) {
    let c = 0;
    while (c < qr.size) {
      if (!qr.modules[r * qr.size + c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < qr.size && qr.modules[r * qr.size + c]) c += 1;
      const run = c - start;
      segments.push(`M${start + margin} ${r + margin}h${run}v1h-${run}z`);
    }
  }
  return {
    viewBox: `0 0 ${total} ${total}`,
    size: total,
    path: segments.join(''),
  };
}
