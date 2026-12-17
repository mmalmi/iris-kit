import {
  normalizeSharedLoginName,
  verifySharedLoginSignedEvent,
} from '../../../packages/identity/src/sharedLogin.ts';
import { getProfileName, getProfilePicture } from '../../../packages/svelte-ui/src/profile.ts';

type ProfileStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type SignedEvent = ReturnType<typeof verifySharedLoginSignedEvent>;

export interface AccountProfile {
  id: string;
  created_at: number;
  name?: string;
  picture?: string;
}

// Keep public display data separate from credentials and session state.
export const PROFILE_PREFIX = 'iris-login:profile:v1:';

function pictureUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* Missing or malformed picture. */ }
}

export function readProfile(pubkey: string, storage?: ProfileStorage): AccountProfile | null {
  try {
    const raw = (storage ?? localStorage).getItem(PROFILE_PREFIX + pubkey);
    if (!raw) return null;
    const profile = JSON.parse(raw);
    if (!/^[a-f0-9]{64}$/.test(profile.id) || !Number.isSafeInteger(profile.created_at)) return null;
    return {
      id: profile.id,
      created_at: profile.created_at,
      name: normalizeSharedLoginName(profile.name),
      picture: pictureUrl(profile.picture),
    };
  } catch {
    return null;
  }
}

export function saveProfile(pubkey: string, event: SignedEvent, storage?: ProfileStorage): boolean {
  try {
    if (event.kind !== 0 || event.pubkey !== pubkey || event.content.length > 65536
      || !Number.isSafeInteger(event.created_at) || event.created_at < 0) return false;
    const previous = readProfile(pubkey, storage);
    if (previous && (previous.created_at > event.created_at
      || (previous.created_at === event.created_at && previous.id <= event.id))) return false;

    const signed = verifySharedLoginSignedEvent(event, pubkey, event);
    const fields = JSON.parse(signed.content);
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return false;
    const profile: AccountProfile = {
      id: signed.id,
      created_at: signed.created_at,
      name: normalizeSharedLoginName(getProfileName(fields)),
      picture: pictureUrl(getProfilePicture(fields)),
    };
    (storage ?? localStorage).setItem(PROFILE_PREFIX + pubkey, JSON.stringify(profile));
    return true;
  } catch {
    // Invalid metadata and full or disabled storage must never block login or signing.
    return false;
  }
}

export function removeProfile(pubkey: string, storage?: ProfileStorage): void {
  try {
    (storage ?? localStorage).removeItem(PROFILE_PREFIX + pubkey);
  } catch { /* The cache is optional. */ }
}
