import { createSharedLoginBridgeHost } from '../../../packages/identity/src/sharedLogin.ts';
import { createBrowserSharedLoginStoreBackend } from './blockStore.ts';
import { createBrowserSharedLoginVault } from './vaultStore.ts';
import { saveProfile } from './profiles.ts';

function resolveAllowedOrigins(): readonly string[] | undefined {
  const configured = import.meta.env.VITE_IRIS_LOGIN_ALLOWED_ORIGINS;
  if (typeof configured === 'string' && configured.trim()) {
    const parsed = configured
      .split(/[\s,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (parsed.length > 0) return parsed;
  }
  return undefined;
}

const vault = createBrowserSharedLoginVault();
const storeBackend = createBrowserSharedLoginStoreBackend();
const allowedOrigins = resolveAllowedOrigins();
const host = createSharedLoginBridgeHost({
  vault,
  onProfile: event => saveProfile(event.pubkey, event),
  storeBackend,
  ...(allowedOrigins ? { allowedOrigins } : {}),
});
host.start();
