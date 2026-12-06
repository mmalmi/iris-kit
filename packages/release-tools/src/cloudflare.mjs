const CLOUDFLARE_ACCOUNTS_URL = 'https://api.cloudflare.com/client/v4/accounts';

function lookupError(response, payload) {
  const code = payload?.errors?.[0]?.code;
  const suffix = code === undefined ? '' : `, code ${code}`;
  return new Error(`Cloudflare account lookup failed (HTTP ${response.status}${suffix})`);
}

/**
 * When `CLOUDFLARE_API_TOKEN` is set without `CLOUDFLARE_ACCOUNT_ID`, resolves
 * the single accessible account ID from Cloudflare's API. Leaves `env` unchanged
 * if the token is unset or an account ID is already provided.
 */
export async function resolveCloudflareEnvironment(env = process.env, fetchImpl = fetch) {
  const token = `${env.CLOUDFLARE_API_TOKEN ?? ''}`.trim();
  const accountId = `${env.CLOUDFLARE_ACCOUNT_ID ?? ''}`.trim();
  if (!token || accountId) return env;

  const response = await fetchImpl(CLOUDFLARE_ACCOUNTS_URL, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await response.json();
  if (!response.ok || payload?.success !== true) {
    throw lookupError(response, payload);
  }

  const accounts = Array.isArray(payload.result) ? payload.result : [];
  if (accounts.length !== 1 || !accounts[0]?.id) {
    throw new Error(
      `Cloudflare API token can access ${accounts.length} accounts. Set CLOUDFLARE_ACCOUNT_ID explicitly.`,
    );
  }

  return { ...env, CLOUDFLARE_ACCOUNT_ID: accounts[0].id };
}
