import { pairBrowserSigner } from '../../../packages/identity/src/browserSigner.ts';
import { createBrowserSharedLoginVault } from './vaultStore.ts';
import {
  encodeSharedLoginNpub,
  normalizeSharedLoginMethod,
  SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
  type LocalNip07Extension,
  type SharedLoginAccountMethod,
  type StoredSharedLoginIdentity,
  type StoredSharedLoginNip46Identity,
  type StoredSharedLoginNsecIdentity,
} from '../../../packages/identity/src/sharedLogin.ts';

const vault = createBrowserSharedLoginVault();
const listEl = document.getElementById('identities')!;
const statusEl = document.getElementById('status')!;
const signOutAllBtn = document.getElementById('sign-out-all') as HTMLButtonElement | null;
const importForm = document.getElementById('import-form') as HTMLFormElement;
const importNsecInput = document.getElementById('import-nsec') as HTMLInputElement;
const importErrorEl = document.getElementById('import-error')!;
const remoteForm = document.getElementById('remote-signer-form') as HTMLFormElement | null;
const remoteBunkerInput = document.getElementById('remote-bunker') as HTMLInputElement | null;
const remoteConnectBtn = document.getElementById('remote-connect-btn') as HTMLButtonElement | null;
const remoteAuthEl = document.getElementById('remote-auth');
const remoteErrorEl = document.getElementById('remote-error');
const extensionConnectBtn = document.getElementById('extension-connect-btn') as HTMLButtonElement | null;

const revealedPubkeys = new Set<string>();

function getLocalExtension(): LocalNip07Extension | null {
  const candidate = (window as unknown as { nostr?: Partial<LocalNip07Extension> }).nostr;
  if (candidate && typeof candidate.getPublicKey === 'function' && typeof candidate.signEvent === 'function') {
    return candidate as LocalNip07Extension;
  }
  return null;
}

function syncExtensionButton(): void {
  if (!extensionConnectBtn) return;
  extensionConnectBtn.hidden = !getLocalExtension();
}

function getHighlightedNpub(): string | null {
  const hash = window.location.hash.replace(/^#/, '');
  if (hash.startsWith('backup=')) {
    try {
      return decodeURIComponent(hash.slice('backup='.length)).trim();
    } catch {
      return null;
    }
  }
  const params = new URLSearchParams(window.location.search);
  return params.get('npub')?.trim() || null;
}

function setStatus(message: string): void {
  statusEl.textContent = message;
}

function hideAllSecrets(): void {
  if (revealedPubkeys.size === 0) return;
  revealedPubkeys.clear();
  void render();
}

function downloadSecretKey(npub: string, nsec: string): void {
  const url = URL.createObjectURL(new Blob([`${nsec}\n`], { type: 'text/plain' }));
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = `iris-login-${npub.slice(0, 16)}.txt`;
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function methodLabel(method: SharedLoginAccountMethod): string {
  if (method === 'nip46') return 'Remote signer';
  if (method === 'extension') return 'Browser extension';
  return 'Secret key';
}

function formatRemoteRelays(identity: StoredSharedLoginNip46Identity): string {
  try {
    const url = new URL(identity.remoteSigner.connection);
    const relays = url.searchParams.getAll('relay');
    if (relays.length === 0) return '';
    return relays.map((relay) => {
      try {
        return new URL(relay).host;
      } catch {
        return relay;
      }
    }).join(', ');
  } catch {
    return '';
  }
}

function renderIdentityCard(
  identity: StoredSharedLoginIdentity,
  highlightedNpub: string | null,
  activePubkey: string | null,
): HTMLElement {
  const npub = encodeSharedLoginNpub(identity.pubkey);
  const method = normalizeSharedLoginMethod(identity.method);
  const isHighlighted = Boolean(highlightedNpub && (highlightedNpub === npub || highlightedNpub === identity.pubkey));
  const isActive = activePubkey === identity.pubkey;
  const isRevealed = method === 'nsec' && revealedPubkeys.has(identity.pubkey);

  const card = document.createElement('article');
  card.className = `identity-card${isHighlighted ? ' highlighted' : ''}`;
  card.dataset.testid = 'shared-identity-card';
  card.dataset.pubkey = identity.pubkey;
  card.dataset.method = method;

  const top = document.createElement('div');
  top.className = 'identity-top';
  const titleWrap = document.createElement('div');
  titleWrap.className = 'identity-title-wrap';
  const title = document.createElement('div');
  title.className = 'identity-name';
  title.textContent = identity.name || `Profile ${npub.slice(0, 12)}…`;
  const methodBadge = document.createElement('span');
  methodBadge.className = 'pill';
  methodBadge.textContent = methodLabel(method);
  titleWrap.append(title, methodBadge);
  if (isActive) {
    const activeBadge = document.createElement('span');
    activeBadge.className = 'pill pill-active';
    activeBadge.textContent = 'Default';
    titleWrap.append(activeBadge);
  }
  const meta = document.createElement('div');
  meta.className = 'identity-meta';
  const relaySuffix = method === 'nip46' ? formatRemoteRelays(identity as StoredSharedLoginNip46Identity) : '';
  meta.textContent = relaySuffix
    ? `${relaySuffix} · Added ${new Date(identity.createdAt).toLocaleString()}`
    : `Created ${new Date(identity.createdAt).toLocaleString()}`;
  top.append(titleWrap, meta);

  const npubLine = document.createElement('div');
  npubLine.className = 'mono';
  npubLine.dataset.testid = 'shared-identity-npub';
  npubLine.textContent = npub;

  const actions = document.createElement('div');
  actions.className = 'actions';

  const copyNpubBtn = document.createElement('button');
  copyNpubBtn.type = 'button';
  copyNpubBtn.className = 'btn';
  copyNpubBtn.textContent = 'Copy npub';
  copyNpubBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(npub);
      setStatus('Copied public key (npub).');
    } catch {
      setStatus('Copy failed. Select the npub manually.');
    }
  });
  actions.append(copyNpubBtn);

  if (!isActive) {
    const activateBtn = document.createElement('button');
    activateBtn.type = 'button';
    activateBtn.className = 'btn';
    activateBtn.dataset.testid = 'set-active-identity';
    activateBtn.textContent = 'Use as default';
    activateBtn.addEventListener('click', async () => {
      await vault.setActiveAccount(identity.pubkey);
      setStatus('Updated default identity for Iris apps.');
      await render();
    });
    actions.append(activateBtn);
  }

  if (method === 'nsec') {
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = isRevealed ? 'btn' : 'btn btn-primary';
    toggleBtn.dataset.testid = isRevealed ? 'hide-secret-key' : 'reveal-secret-key';
    toggleBtn.textContent = isRevealed ? 'Hide secret key' : 'Reveal secret key';
    toggleBtn.addEventListener('click', () => {
      if (revealedPubkeys.has(identity.pubkey)) {
        revealedPubkeys.delete(identity.pubkey);
      } else if (document.visibilityState !== 'hidden') {
        revealedPubkeys.add(identity.pubkey);
      }
      void render();
    });
    actions.append(toggleBtn);
  }

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn btn-danger';
  removeBtn.dataset.testid = 'remove-shared-identity';
  removeBtn.textContent = method === 'nip46' ? 'Disconnect' : 'Remove';
  removeBtn.addEventListener('click', async () => {
    const confirmMsg = method === 'nsec'
      ? 'Remove this identity from login.iris.to? Make sure you have backed up its secret key first.'
      : method === 'nip46'
        ? 'Disconnect this remote signer from login.iris.to?'
        : 'Remove this browser extension identity from login.iris.to?';
    if (!window.confirm(confirmMsg)) {
      return;
    }
    revealedPubkeys.delete(identity.pubkey);
    await vault.removeIdentity(identity.pubkey);
    setStatus('Identity removed from this browser.');
    await render();
  });
  actions.append(removeBtn);

  card.append(top, npubLine);

  if (isRevealed) {
    const nsec = (identity as StoredSharedLoginNsecIdentity).nsec;
    const textarea = document.createElement('textarea');
    textarea.className = 'secret-box';
    textarea.dataset.testid = 'shared-identity-nsec';
    textarea.readOnly = true;
    textarea.rows = 2;
    textarea.spellcheck = false;
    textarea.value = nsec;
    textarea.addEventListener('focus', () => textarea.select());

    const secretActions = document.createElement('div');
    secretActions.className = 'actions';

    const copyKeyBtn = document.createElement('button');
    copyKeyBtn.type = 'button';
    copyKeyBtn.className = 'btn btn-primary';
    copyKeyBtn.dataset.testid = 'copy-secret-key';
    copyKeyBtn.textContent = 'Copy nsec';
    copyKeyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(nsec);
        setStatus('Copied secret key. Keep it somewhere safe.');
      } catch {
        setStatus('Copy failed. Select the key or download it.');
      }
    });

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.className = 'btn';
    downloadBtn.dataset.testid = 'download-secret-key';
    downloadBtn.textContent = 'Download backup';
    downloadBtn.addEventListener('click', () => {
      downloadSecretKey(npub, nsec);
      setStatus('Downloaded secret key backup file.');
    });

    secretActions.append(copyKeyBtn, downloadBtn);
    card.append(textarea, secretActions);
  }

  card.append(actions);
  return card;
}

async function render(): Promise<void> {
  syncExtensionButton();
  const highlightedNpub = getHighlightedNpub();
  const [identities, session] = await Promise.all([
    vault.listStoredIdentities(),
    vault.getSession({ includeExtension: true }),
  ]);
  const activePubkey = session.status === 'active' ? (session.activeAccount?.pubkey ?? null) : null;
  if (signOutAllBtn) {
    signOutAllBtn.hidden = !activePubkey;
  }
  listEl.replaceChildren();

  if (identities.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.dataset.testid = 'empty-identities';
    empty.textContent = 'No shared identities saved in this browser yet.';
    listEl.append(empty);
    return;
  }

  const ordered = [...identities].sort((a, b) => {
    const aNpub = encodeSharedLoginNpub(a.pubkey);
    const bNpub = encodeSharedLoginNpub(b.pubkey);
    const aMatch = highlightedNpub && (highlightedNpub === aNpub || highlightedNpub === a.pubkey) ? 1 : 0;
    const bMatch = highlightedNpub && (highlightedNpub === bNpub || highlightedNpub === b.pubkey) ? 1 : 0;
    if (aMatch !== bMatch) return bMatch - aMatch;
    if (a.pubkey === activePubkey && b.pubkey !== activePubkey) return -1;
    if (b.pubkey === activePubkey && a.pubkey !== activePubkey) return 1;
    return b.createdAt - a.createdAt;
  });

  for (const identity of ordered) {
    listEl.append(renderIdentityCard(identity, highlightedNpub, activePubkey));
  }
}

signOutAllBtn?.addEventListener('click', async () => {
  await vault.signOut();
  setStatus('Signed out across Iris apps. Your saved keys remain here until removed.');
  await render();
});

importForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  importErrorEl.textContent = '';
  try {
    const imported = await vault.importNsec(importNsecInput.value);
    importNsecInput.value = '';
    setStatus(`Imported ${imported.name || imported.npub.slice(0, 16)}.`);
    await render();
  } catch (error) {
    importErrorEl.textContent = error instanceof Error ? error.message : 'Could not import secret key.';
  }
});

remoteForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!remoteBunkerInput || !remoteConnectBtn || !remoteErrorEl || !remoteAuthEl) return;
  const bunker = remoteBunkerInput.value.trim();
  if (!bunker) return;
  remoteErrorEl.textContent = '';
  remoteAuthEl.textContent = 'Waiting for your signer…';
  remoteConnectBtn.disabled = true;
  remoteBunkerInput.disabled = true;
  try {
    const session = await pairBrowserSigner(bunker, {
      name: 'Iris Login',
      permissions: SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
      onAuth(url) {
        try {
          const parsed = new URL(url);
          if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return;
          const link = document.createElement('a');
          link.href = parsed.href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = 'Open signer to approve connection';
          remoteAuthEl.replaceChildren(link);
        } catch {
          // Ignore invalid auth url.
        }
      },
    });
    const imported = await vault.importRemoteSigner(session);
    remoteBunkerInput.value = '';
    remoteAuthEl.textContent = '';
    setStatus(`Connected remote signer ${imported.npub.slice(0, 16)}.`);
    await render();
  } catch (error) {
    remoteAuthEl.textContent = '';
    remoteErrorEl.textContent = error instanceof Error ? error.message : 'Could not connect remote signer.';
  } finally {
    remoteConnectBtn.disabled = false;
    remoteBunkerInput.disabled = false;
  }
});

extensionConnectBtn?.addEventListener('click', async () => {
  if (!remoteErrorEl) return;
  remoteErrorEl.textContent = '';
  const extension = getLocalExtension();
  if (!extension) {
    remoteErrorEl.textContent = 'No Nostr browser extension found.';
    return;
  }
  extensionConnectBtn.disabled = true;
  try {
    const pubkey = await extension.getPublicKey();
    const account = await vault.registerExtension(pubkey);
    setStatus(`Connected browser extension ${account.npub.slice(0, 16)}.`);
    await render();
  } catch (error) {
    remoteErrorEl.textContent = error instanceof Error ? error.message : 'Could not connect browser extension.';
  } finally {
    extensionConnectBtn.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hideAllSecrets();
});
window.addEventListener('pagehide', hideAllSecrets);
window.addEventListener('hashchange', () => void render());
window.addEventListener('load', syncExtensionButton);
window.setTimeout(syncExtensionButton, 500);

void render();
