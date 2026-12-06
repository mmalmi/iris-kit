const ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const CHAR_MAP = new Int8Array(128).fill(-1);
for (let i = 0; i < ALPHABET.length; i += 1) {
  CHAR_MAP[ALPHABET.charCodeAt(i)] = i;
}

const HEX_TABLE: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const HEX_NIBBLE = new Int8Array(128).fill(-1);
for (let i = 0; i < 10; i += 1) HEX_NIBBLE[48 + i] = i;
for (let i = 0; i < 6; i += 1) {
  HEX_NIBBLE[65 + i] = 10 + i;
  HEX_NIBBLE[97 + i] = 10 + i;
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

function polymodStep(chk: number, value: number): number {
  const top = chk >>> 25;
  let next = ((chk & 0x1ffffff) << 5) ^ value;
  if (top & 1) next ^= 0x3b6a57b2;
  if (top & 2) next ^= 0x26508e6d;
  if (top & 4) next ^= 0x1ea119fa;
  if (top & 8) next ^= 0x3d4233dd;
  if (top & 16) next ^= 0x2a1462b3;
  return next;
}

function decodeBech32(value: string): { hrp: string; bytes: Uint8Array; canonical: string } | null {
  const len = value.length;
  if (len < 8 || len > MAX_BECH32_LENGTH) {
    return null;
  }

  let hasLower = false;
  let hasUpper = false;
  let sep = -1;
  for (let i = 0; i < len; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 33 || code > 126) {
      return null;
    }
    if (code >= 97 && code <= 122) hasLower = true;
    else if (code >= 65 && code <= 90) hasUpper = true;
    if (code === 49) sep = i; // '1'
  }
  if (hasLower && hasUpper) {
    return null;
  }
  if (sep < 1 || sep + 7 > len) {
    return null;
  }

  const lower = hasUpper ? value.toLowerCase() : value;
  let chk = 1;
  for (let i = 0; i < sep; i += 1) {
    chk = polymodStep(chk, lower.charCodeAt(i) >>> 5);
  }
  chk = polymodStep(chk, 0);
  for (let i = 0; i < sep; i += 1) {
    chk = polymodStep(chk, lower.charCodeAt(i) & 31);
  }

  const dataEnd = len - 6;
  const payloadWordCount = dataEnd - (sep + 1);
  const bytes = new Uint8Array((payloadWordCount * 5) >>> 3);
  let acc = 0;
  let bits = 0;
  let outPos = 0;

  for (let i = sep + 1; i < len; i += 1) {
    const code = lower.charCodeAt(i);
    const digit = code < 128 ? CHAR_MAP[code]! : -1;
    if (digit < 0) {
      return null;
    }
    chk = polymodStep(chk, digit);
    if (i < dataEnd) {
      acc = (acc << 5) | digit;
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        bytes[outPos++] = (acc >>> bits) & 0xff;
      }
    }
  }

  if ((chk >>> 0) !== 1) {
    return null;
  }
  if (bits >= 5 || ((acc << (8 - bits)) & 0xff) !== 0) {
    return null;
  }

  const hrp = lower.slice(0, sep);
  return { hrp, bytes: outPos === bytes.length ? bytes : bytes.subarray(0, outPos), canonical: lower };
}

function encodeBech32(hrp: string, bytes: Uint8Array): string {
  let chk = 1;
  for (let i = 0; i < hrp.length; i += 1) {
    chk = polymodStep(chk, hrp.charCodeAt(i) >>> 5);
  }
  chk = polymodStep(chk, 0);
  for (let i = 0; i < hrp.length; i += 1) {
    chk = polymodStep(chk, hrp.charCodeAt(i) & 31);
  }

  let out = `${hrp}1`;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    acc = (acc << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      const word = (acc >>> bits) & 31;
      chk = polymodStep(chk, word);
      out += ALPHABET[word]!;
    }
  }
  if (bits > 0) {
    const word = (acc << (5 - bits)) & 31;
    chk = polymodStep(chk, word);
    out += ALPHABET[word]!;
  }

  for (let i = 0; i < 6; i += 1) {
    chk = polymodStep(chk, 0);
  }
  const mod = (chk >>> 0) ^ 1;
  for (let i = 0; i < 6; i += 1) {
    out += ALPHABET[(mod >>> (5 * (5 - i))) & 31]!;
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += HEX_TABLE[bytes[i]!]!;
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const normalized = hex.length === 64 ? hex : hex.trim();
  if (normalized.length !== 64) {
    throw new RangeError('Expected 64-character hex string');
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    const c1 = normalized.charCodeAt(i * 2);
    const c2 = normalized.charCodeAt(i * 2 + 1);
    const hi = c1 < 128 ? HEX_NIBBLE[c1]! : -1;
    const lo = c2 < 128 ? HEX_NIBBLE[c2]! : -1;
    if (hi < 0 || lo < 0) {
      throw new RangeError('Expected 64-character hex string');
    }
    bytes[i] = (hi << 4) | lo;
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
    const value = bytes.subarray(offset, offset + length);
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
