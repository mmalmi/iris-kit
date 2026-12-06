const ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3] as const;
const CHAR_MAP = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i += 1) {
  CHAR_MAP[ALPHABET.charCodeAt(i)] = i;
}

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const MAX_BECH32_LENGTH = 16_384;
const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

export type DecodedNip19Public =
  | { type: 'npub'; pubkey: string; bech32: string }
  | { type: 'note'; id: string; bech32: string }
  | { type: 'nprofile'; pubkey: string; relays: string[]; bech32: string }
  | {
      type: 'nevent';
      id: string;
      relays: string[];
      author?: string;
      kind?: number;
      bech32: string;
    }
  | {
      type: 'naddr';
      identifier: string;
      pubkey: string;
      kind: number;
      relays: string[];
      bech32: string;
    };

export function isHex64(value: string): boolean {
  return value.length === 64 && HEX_64_RE.test(value);
}

function polymod(values: number[]): number {
  let chk = 1;
  for (let i = 0; i < values.length; i += 1) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ values[i]!;
    for (let bit = 0; bit < 5; bit += 1) {
      if ((top >>> bit) & 1) {
        chk ^= GENERATOR[bit]!;
      }
    }
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const expanded: number[] = [];
  for (let i = 0; i < hrp.length; i += 1) {
    expanded.push(hrp.charCodeAt(i) >>> 5);
  }
  expanded.push(0);
  for (let i = 0; i < hrp.length; i += 1) {
    expanded.push(hrp.charCodeAt(i) & 31);
  }
  return expanded;
}

function convertBits(
  data: readonly number[] | Uint8Array,
  fromBits: number,
  toBits: number,
  pad: boolean,
): Uint8Array | null {
  let acc = 0;
  let bits = 0;
  const maxv = (1 << toBits) - 1;
  const out: number[] = [];

  for (let i = 0; i < data.length; i += 1) {
    const value = data[i]!;
    if (value < 0 || value >>> fromBits !== 0) {
      return null;
    }
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      out.push((acc >>> bits) & maxv);
    }
  }

  if (pad) {
    if (bits > 0) {
      out.push((acc << (toBits - bits)) & maxv);
    }
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    return null;
  }

  return new Uint8Array(out);
}

function decodeBech32(value: string): { hrp: string; bytes: Uint8Array; canonical: string } | null {
  if (!value || value.length < 8 || value.length > MAX_BECH32_LENGTH) {
    return null;
  }

  let hasLower = false;
  let hasUpper = false;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 33 || code > 126) {
      return null;
    }
    if (code >= 97 && code <= 122) hasLower = true;
    else if (code >= 65 && code <= 90) hasUpper = true;
  }
  if (hasLower && hasUpper) {
    return null;
  }

  const lower = hasUpper ? value.toLowerCase() : value;
  const sep = lower.lastIndexOf('1');
  if (sep < 1 || sep + 7 > lower.length) {
    return null;
  }

  const hrp = lower.slice(0, sep);
  const words: number[] = [];
  for (let i = sep + 1; i < lower.length; i += 1) {
    const code = lower.charCodeAt(i);
    const digit = code < 128 ? CHAR_MAP[code]! : -1;
    if (digit < 0) {
      return null;
    }
    words.push(digit);
  }

  if (polymod([...hrpExpand(hrp), ...words]) !== 1) {
    return null;
  }

  const bytes = convertBits(words.slice(0, -6), 5, 8, false);
  if (!bytes) {
    return null;
  }

  return { hrp, bytes, canonical: lower };
}

function encodeBech32(hrp: string, bytes: Uint8Array): string {
  const words = convertBits(bytes, 8, 5, true);
  if (!words) {
    throw new RangeError('Failed to convert bytes to 5-bit words');
  }
  const values = [...hrpExpand(hrp), ...words, 0, 0, 0, 0, 0, 0];
  const mod = polymod(values) ^ 1;
  let out = `${hrp}1`;
  for (let i = 0; i < words.length; i += 1) {
    out += ALPHABET[words[i]!]!;
  }
  for (let i = 0; i < 6; i += 1) {
    out += ALPHABET[(mod >>> (5 * (5 - i))) & 31]!;
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const normalized = hex.trim().toLowerCase();
  if (!isHex64(normalized)) {
    throw new RangeError('Expected 64-character hex string');
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    bytes[i] = Number.parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function parseTlv(bytes: Uint8Array): Map<number, Uint8Array[]> | null {
  const tlv = new Map<number, Uint8Array[]>();
  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 2 > bytes.length) {
      return null;
    }
    const type = bytes[offset]!;
    const length = bytes[offset + 1]!;
    offset += 2;
    if (offset + length > bytes.length) {
      return null;
    }
    const value = bytes.slice(offset, offset + length);
    offset += length;
    const list = tlv.get(type);
    if (list) list.push(value);
    else tlv.set(type, [value]);
  }
  return tlv;
}

function readUint32BE(bytes: Uint8Array): number | null {
  if (bytes.length !== 4) {
    return null;
  }
  return (
    ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0
  );
}

export function encodeNpub(pubkeyHex: string): string {
  return encodeBech32('npub', hexToBytes(pubkeyHex));
}

export function encodeNote(eventIdHex: string): string {
  return encodeBech32('note', hexToBytes(eventIdHex));
}

/**
 * Decode a public NIP-19 Bech32 entity (`npub`, `nprofile`, `note`, `nevent`, `naddr`).
 * Secret keys (`nsec`) and malformed/invalid-checksum entities return `null`.
 */
export function decodeNip19Public(value: string): DecodedNip19Public | null {
  const decoded = decodeBech32(value);
  if (!decoded) {
    return null;
  }

  const { hrp, bytes, canonical } = decoded;
  if (hrp === 'npub') {
    if (bytes.length !== 32) return null;
    return { type: 'npub', pubkey: bytesToHex(bytes), bech32: canonical };
  }

  if (hrp === 'note') {
    if (bytes.length !== 32) return null;
    return { type: 'note', id: bytesToHex(bytes), bech32: canonical };
  }

  if (hrp === 'nprofile') {
    const tlv = parseTlv(bytes);
    if (!tlv) return null;
    const special = tlv.get(0)?.[0];
    if (!special || special.length !== 32) return null;
    const relays = (tlv.get(1) ?? []).map((entry) => utf8Decoder.decode(entry));
    return {
      type: 'nprofile',
      pubkey: bytesToHex(special),
      relays,
      bech32: canonical,
    };
  }

  if (hrp === 'nevent') {
    const tlv = parseTlv(bytes);
    if (!tlv) return null;
    const special = tlv.get(0)?.[0];
    if (!special || special.length !== 32) return null;
    const relays = (tlv.get(1) ?? []).map((entry) => utf8Decoder.decode(entry));
    const authorBytes = tlv.get(2)?.[0];
    if (authorBytes && authorBytes.length !== 32) return null;
    const kindBytes = tlv.get(3)?.[0];
    const kind = kindBytes ? readUint32BE(kindBytes) : undefined;
    if (kindBytes && kind === null) return null;
    return {
      type: 'nevent',
      id: bytesToHex(special),
      relays,
      ...(authorBytes ? { author: bytesToHex(authorBytes) } : {}),
      ...(kind !== undefined && kind !== null ? { kind } : {}),
      bech32: canonical,
    };
  }

  if (hrp === 'naddr') {
    const tlv = parseTlv(bytes);
    if (!tlv) return null;
    const special = tlv.get(0)?.[0];
    const pubkeyBytes = tlv.get(2)?.[0];
    const kindBytes = tlv.get(3)?.[0];
    if (!special || !pubkeyBytes || pubkeyBytes.length !== 32 || !kindBytes) {
      return null;
    }
    const kind = readUint32BE(kindBytes);
    if (kind === null) return null;
    const relays = (tlv.get(1) ?? []).map((entry) => utf8Decoder.decode(entry));
    return {
      type: 'naddr',
      identifier: utf8Decoder.decode(special),
      pubkey: bytesToHex(pubkeyBytes),
      kind,
      relays,
      bech32: canonical,
    };
  }

  return null;
}
