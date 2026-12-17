const BECH32_ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_CHAR_MAP = new Int8Array(128).fill(-1);
for (let i = 0; i < BECH32_ALPHABET.length; i += 1) {
  BECH32_CHAR_MAP[BECH32_ALPHABET.charCodeAt(i)] = i;
}

const HEX_NIBBLE = new Int8Array(128).fill(-1);
for (let i = 0; i < 10; i += 1) HEX_NIBBLE[48 + i] = i;
for (let i = 0; i < 6; i += 1) {
  HEX_NIBBLE[65 + i] = 10 + i;
  HEX_NIBBLE[97 + i] = 10 + i;
}

const SECP256K1_ORDER = new Uint8Array([
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
  0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xfe,
  0xba, 0xae, 0xdc, 0xe6, 0xaf, 0x48, 0xa0, 0x3b,
  0xbf, 0xd2, 0x5e, 0x8c, 0xd0, 0x36, 0x41, 0x41,
]);

const SECRET_KEY_BECH32_RE = /(?:nsec1|ncryptsec1)/i;
const SECRET_KEY_HEX_TOKEN_RE = /(?:^|\s)[0-9a-f]{64}(?:\s|$)/i;
const HEX_64_RE = /^[0-9a-f]{64}$/i;

export const SECRET_KEY_NAME_ERROR = 'Enter a public name, not a secret key. Use Sign in instead.';

export type ImmediateKeyKind = 'secret' | 'public';

export type SignInModalMode = 'create-profile' | 'sign-in';

export interface SignInModalQuickAccount {
  id: string;
  name: string;
  subtitle?: string;
  picture?: string | null;
  avatarKey?: string;
  removable?: boolean;
  removeLabel?: string;
  actionLabel?: string;
}

export interface ClassifyImmediateKeyOptions {
  allowPublicKey?: boolean;
  allowHexKey?: boolean;
  hexMode?: 'secret' | 'public';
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

function stripNostrPrefix(value: string): string {
  return value.trim().replace(/^nostr:/i, '');
}

function isValidSecp256k1Scalar(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  let nonZero = false;
  for (let i = 0; i < 32; i += 1) {
    if (bytes[i] !== 0) {
      nonZero = true;
      break;
    }
  }
  if (!nonZero) return false;
  for (let i = 0; i < 32; i += 1) {
    if (bytes[i]! < SECP256K1_ORDER[i]!) return true;
    if (bytes[i]! > SECP256K1_ORDER[i]!) return false;
  }
  return false;
}

function decodeBech32Key32(value: string, expectedHrp: 'nsec' | 'npub'): Uint8Array | null {
  const clean = stripNostrPrefix(value);
  // 4-char hrp + '1' + 52 data chars + 6 checksum chars = 63 chars
  if (clean.length !== 63) return null;

  let hasLower = false;
  let hasUpper = false;
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    if (code >= 97 && code <= 122) hasLower = true;
    else if (code >= 65 && code <= 90) hasUpper = true;
  }
  if (hasLower && hasUpper) return null;

  const lower = hasUpper ? clean.toLowerCase() : clean;
  if (!lower.startsWith(`${expectedHrp}1`)) return null;

  let chk = 1;
  for (let i = 0; i < 4; i += 1) {
    chk = polymodStep(chk, lower.charCodeAt(i) >>> 5);
  }
  chk = polymodStep(chk, 0);
  for (let i = 0; i < 4; i += 1) {
    chk = polymodStep(chk, lower.charCodeAt(i) & 31);
  }

  const dataEnd = lower.length - 6;
  const bytes = new Uint8Array(32);
  let acc = 0;
  let bits = 0;
  let outPos = 0;

  for (let i = 5; i < lower.length; i += 1) {
    const code = lower.charCodeAt(i);
    const digit = code < 128 ? BECH32_CHAR_MAP[code]! : -1;
    if (digit < 0) {
      bytes.fill(0);
      return null;
    }
    chk = polymodStep(chk, digit);
    if (i < dataEnd) {
      acc = (acc << 5) | digit;
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        if (outPos >= 32) {
          bytes.fill(0);
          return null;
        }
        bytes[outPos++] = (acc >>> bits) & 0xff;
      }
    }
  }

  if ((chk >>> 0) !== 1 || outPos !== 32 || bits >= 5 || ((acc << (8 - bits)) & 0xff) !== 0) {
    bytes.fill(0);
    return null;
  }

  return bytes;
}

/**
 * Returns true if `value` contains secret key material (`nsec1…`, `ncryptsec1…`,
 * or a standalone 64-character hex key) that must never enter a public name field.
 */
export function containsSecretKey(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0) return false;
  return SECRET_KEY_BECH32_RE.test(value) || SECRET_KEY_HEX_TOKEN_RE.test(value);
}

/**
 * Returns an inline error message if `value` contains a secret key, otherwise `null`.
 */
export function validateProfileNameInput(value: string): string | null {
  return containsSecretKey(value) ? SECRET_KEY_NAME_ERROR : null;
}

export function isValidNsec(value: string): boolean {
  const bytes = decodeBech32Key32(value, 'nsec');
  if (!bytes) return false;
  try {
    return isValidSecp256k1Scalar(bytes);
  } finally {
    bytes.fill(0);
  }
}

export function isValidNpub(value: string): boolean {
  const bytes = decodeBech32Key32(value, 'npub');
  if (!bytes) return false;
  bytes.fill(0);
  return true;
}

export function isValidHexKey(value: string, mode: 'secret' | 'public' = 'secret'): boolean {
  const clean = stripNostrPrefix(value);
  if (!HEX_64_RE.test(clean)) return false;
  if (mode === 'public') return true;
  const bytes = new Uint8Array(32);
  try {
    for (let i = 0; i < 32; i += 1) {
      const hi = HEX_NIBBLE[clean.charCodeAt(i * 2)]!;
      const lo = HEX_NIBBLE[clean.charCodeAt(i * 2 + 1)]!;
      if (hi < 0 || lo < 0) return false;
      bytes[i] = (hi << 4) | lo;
    }
    return isValidSecp256k1Scalar(bytes);
  } finally {
    bytes.fill(0);
  }
}

/**
 * Classifies a complete, cryptographically valid Nostr key entered in a sign-in
 * key input so callers can log in immediately without waiting for form submit.
 */
export function classifyImmediateKeyInput(
  value: string,
  options: ClassifyImmediateKeyOptions = {},
): ImmediateKeyKind | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const allowPublicKey = options.allowPublicKey === true;
  const allowHexKey = options.allowHexKey !== false;
  const hexMode = options.hexMode ?? (allowPublicKey ? 'public' : 'secret');

  if (isValidNsec(value)) return 'secret';
  if (allowPublicKey && isValidNpub(value)) return 'public';
  if (allowHexKey && isValidHexKey(value, hexMode)) return hexMode;
  return null;
}

export function isImmediateKeyInput(
  value: string,
  options: ClassifyImmediateKeyOptions = {},
): boolean {
  return classifyImmediateKeyInput(value, options) !== null;
}

/**
 * Formats a user-facing auth error while guaranteeing secret key material is never echoed.
 */
export function sanitizeAuthErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const trimmed = raw.trim();
  if (!trimmed || containsSecretKey(trimmed)) return fallback;
  return trimmed;
}
