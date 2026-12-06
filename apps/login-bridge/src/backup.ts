import { createBrowserSharedLoginVault } from './vaultStore.ts';
import {
  encodeSharedLoginNpub,
  type StoredSharedLoginIdentity,
} from '../../../packages/identity/src/sharedLogin.ts';

const vault = createBrowserSharedLoginVault();
const listEl = document.getElementById('identities')!;
const statusEl = document.getElementById('status')!;
const importForm = document.getElementById('import-form') as HTMLFormElement;
const importNsecInput = document.getElementById('import-nsec') as HTMLInputElement;
const importNameInput = document.getElementById('import-name') as HTMLInputElement;
const importErrorEl = document.getElementById('import-error')!;

const revealedPubkeys = new Set<string>();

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

function renderIdentityCard(identity: StoredSharedLoginIdentity, highlightedNpub: string | null): HTMLElement {
  const npub = encodeSharedLoginNpub(identity.pubkey);
  const isHighlighted = Boolean(highlightedNpub && (highlightedNpub === npub || highlightedNpub === identity.pubkey));
  const isRevealed = revealedPubkeys.has(identity.pubkey);

  const card = document.createElement('article');
  card.className = `identity-card${isHighlighted ? ' highlighted' : ''}`;
  card.dataset.testid = 'shared-identity-card';
  card.dataset.pubkey = identity.pubkey;

  const top = document.createElement('div');
  top.className = 'identity-top';
  const title = document.createElement('div');
  title.className = 'identity-name';
  title.textContent = identity.name || `Profile ${npub.slice(0, 12)}…`;
  const meta = document.createElement('div');
  meta.className = 'identity-meta';
  meta.textContent = `Created ${new Date(identity.createdAt).toLocaleString()}`;
  top.append(title, meta);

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

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn btn-danger';
  removeBtn.dataset.testid = 'remove-shared-identity';
  removeBtn.textContent = 'Remove';
  removeBtn.addEventListener('click', async () => {
    if (!window.confirm('Remove this identity from login.iris.to? Make sure you have backed up its secret key first.')) {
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
    const textarea = document.createElement('textarea');
    textarea.className = 'secret-box';
    textarea.dataset.testid = 'shared-identity-nsec';
    textarea.readOnly = true;
    textarea.rows = 2;
    textarea.spellcheck = false;
    textarea.value = identity.nsec;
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
        await navigator.clipboard.writeText(identity.nsec);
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
      downloadSecretKey(npub, identity.nsec);
      setStatus('Downloaded secret key backup file.');
    });

    secretActions.append(copyKeyBtn, downloadBtn);
    card.append(textarea, secretActions);
  }

  card.append(actions);
  return card;
}

async function render(): Promise<void> {
  const highlightedNpub = getHighlightedNpub();
  const identities = await vault.listStoredIdentities();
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
    return b.createdAt - a.createdAt;
  });

  for (const identity of ordered) {
    listEl.append(renderIdentityCard(identity, highlightedNpub));
  }
}

importForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  importErrorEl.textContent = '';
  try {
    const imported = await vault.importNsec(importNsecInput.value, {
      name: importNameInput.value,
    });
    importNsecInput.value = '';
    importNameInput.value = '';
    setStatus(`Imported ${imported.name || imported.npub.slice(0, 16)}.`);
    await render();
  } catch (error) {
    importErrorEl.textContent = error instanceof Error ? error.message : 'Could not import secret key.';
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hideAllSecrets();
});
window.addEventListener('pagehide', hideAllSecrets);
window.addEventListener('hashchange', () => void render());

void render();
