import {
  createSharedLoginBridgeHost,
  DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS,
} from '../../../packages/identity/src/sharedLogin.ts';
import { createBrowserSharedLoginStoreBackend } from './blockStore.ts';
import { createBrowserSharedLoginVault } from './vaultStore.ts';

function resolveAllowedOrigins(): readonly string[] {
  const configured = import.meta.env.VITE_IRIS_LOGIN_ALLOWED_ORIGINS;
  if (typeof configured === 'string' && configured.trim()) {
    const parsed = configured
      .split(/[\s,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (parsed.length > 0) return parsed;
  }
  return DEFAULT_SHARED_LOGIN_ALLOWED_ORIGINS;
}

const vault = createBrowserSharedLoginVault();
const storeBackend = createBrowserSharedLoginStoreBackend();
const host = createSharedLoginBridgeHost({
  vault,
  storeBackend,
  allowedOrigins: resolveAllowedOrigins(),
});
host.start();
