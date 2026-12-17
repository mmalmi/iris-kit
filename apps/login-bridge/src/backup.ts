import { pairBrowserSigner } from '../../../packages/identity/src/browserSigner.ts';
import { isImmediateKeyInput } from '../../../packages/svelte-ui/src/authInput.ts';
import { getMinidenticonUri } from '../../../packages/svelte-ui/src/minidenticon.ts';
import { generateImgProxyUrl } from '../../../packages/svelte-ui/src/imgproxy.ts';
import { coolName } from '../../../packages/svelte-ui/src/profile.ts';
import { PROFILE_PREFIX, readProfile } from './profiles.ts';
import { createBrowserSharedLoginVault } from './vaultStore.ts';
import {
  encodeSharedLoginNpub,
  normalizeSharedLoginMethod,
  SHARED_LOGIN_REMOTE_SIGNER_PERMISSIONS,
  type LocalNip07Extension,
  type StoredSharedLoginIdentity,
  type StoredSharedLoginNip46Identity,
  type StoredSharedLoginNsecIdentity,
} from '../../../packages/identity/src/sharedLogin.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
const COPY_FEEDBACK_MS = 1800;

const ICON_PATHS = {
  copy: 'M16 2H6a2 2 0 0 0-2 2v12h2V4h10V2zm3 4H10a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2z',
  check: 'M9.55 18 3.85 12.3l1.42-1.42 4.28 4.28 9.18-9.18 1.42 1.42z',
  key: 'M12.65 10A6 6 0 1 0 7 18a6 6 0 0 0 5.65-4H17v4h4v-4h2v-4H12.65zM7 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4z',
  activate: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
  signOut: 'M17 7l-1.41 1.41L18.17 11H8v2h10.17l-2.58 2.58L17 17l5-5zM4 5h8V3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8v-2H4V5z',
  trash: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
} as const;

type IconName = keyof typeof ICON_PATHS;

const vault = createBrowserSharedLoginVault();
const listEl = document.getElementById('identities')!;
const statusEl = document.getElementById('status')!;
const addAccount = document.getElementById('add-account') as HTMLDetailsElement;
const methods = document.getElementById('methods') as HTMLFieldSetElement;
const importForm = document.getElementById('import-form') as HTMLFormElement;
const importNsecInput = document.getElementById('import-nsec') as HTMLInputElement;
const importErrorEl = document.getElementById('import-error')!;
const remoteForm = document.getElementById('remote-signer-form') as HTMLFormElement | null;
const remoteBunkerInput = document.getElementById('remote-bunker') as HTMLInputElement | null;
const remoteConnectBtn = document.getElementById('remote-connect-btn') as HTMLButtonElement | null;
const remoteAuthEl = document.getElementById('remote-auth');
const remoteErrorEl = document.getElementById('remote-error');
const extensionConnectBtn = document.getElementById('extension-connect-btn') as HTMLButtonElement | null;
const extensionErrorEl = document.getElementById('extension-error')!;

function createIcon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', 'btn-icon');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('d', ICON_PATHS[name]);
  svg.append(path);
  return svg;
}

function setButtonContent(button: HTMLButtonElement, icon: IconName, label: string): void {
  const text = document.createElement('span');
  text.textContent = label;
  button.replaceChildren(createIcon(icon), text);
}

function createCopyButton(options: {
  icon: IconName;
  label: string;
  copiedLabel?: string;
  testId: string;
  getValue: () => string;
  onError: () => void;
}): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn';
  button.dataset.testid = options.testId;
  setButtonContent(button, options.icon, options.label);

  let resetTimer: number | null = null;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(options.getValue());
      if (resetTimer !== null) window.clearTimeout(resetTimer);
      if (!button.style.minWidth) {
        const width = button.getBoundingClientRect().width;
        if (width > 0) button.style.minWidth = `${width}px`;
      }
      button.classList.add('btn-copied');
      setButtonContent(button, 'check', options.copiedLabel ?? 'Copied');
      setStatus('');
      resetTimer = window.setTimeout(() => {
        resetTimer = null;
        if (!button.isConnected) return;
        button.classList.remove('btn-copied');
        button.style.minWidth = '';
        setButtonContent(button, options.icon, options.label);
      }, COPY_FEEDBACK_MS);
    } catch {
      options.onError();
    }
  });
  return button;
}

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

function fallbackName(identity: { pubkey: string; name?: string }): string {
  const explicit = typeof identity.name === 'string' ? identity.name.trim() : '';
  if (explicit && explicit.toLowerCase() !== 'account') {
    return explicit;
  }
  return coolName(identity.pubkey);
}

function resolveIdentityDisplayName(identity: { pubkey: string; name?: string }): string {
  return readProfile(identity.pubkey)?.name || fallbackName(identity);
}

function createIdentityAvatar(pubkey: string, picture?: string): HTMLSpanElement {
  const wrap = document.createElement('span');
  wrap.className = 'identity-avatar';
  wrap.setAttribute('aria-hidden', 'true');
  const img = document.createElement('img');
  img.src = getMinidenticonUri(pubkey, 55, 50);
  img.alt = '';
  img.width = 40;
  img.height = 40;
  wrap.append(img);
  if (picture) {
    void generateImgProxyUrl(picture, { width: 40, height: 40, dpr: 2, square: true }).then(src => {
      if (!src || !wrap.isConnected) return;
      const avatar = new Image(40, 40);
      avatar.alt = '';
      avatar.crossOrigin = 'anonymous';
      avatar.referrerPolicy = 'no-referrer';
      avatar.onload = () => wrap.replaceChildren(avatar);
      avatar.src = src;
    });
  }
  return wrap;
}

function updateProfile(card: HTMLElement): void {
  const pubkey = card.dataset.pubkey!;
  const profile = readProfile(pubkey);
  const title = card.querySelector<HTMLElement>('.identity-name')!;
  const name = profile?.name || title.dataset.fallback!;
  title.textContent = name;
  title.title = name;
  card.setAttribute('aria-label', name);
  const avatar = createIdentityAvatar(pubkey, profile?.picture);
  card.querySelector('.identity-avatar')?.remove();
  title.before(avatar);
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

  const card = document.createElement('article');
  card.className = `identity-card${isHighlighted ? ' highlighted' : ''}`;
  card.dataset.testid = 'shared-identity-card';
  card.dataset.pubkey = identity.pubkey;
  card.dataset.method = method;

  const profile = document.createElement('div');
  profile.className = 'identity-profile';
  const title = document.createElement('div');
  title.className = 'identity-name';
  title.dataset.fallback = fallbackName(identity);
  profile.append(title);

  if (isActive) {
    const active = document.createElement('span');
    active.className = 'identity-active';
    active.textContent = 'Active';
    profile.append(active);
  }
  card.append(profile);
  updateProfile(card);

  const actions = document.createElement('div');
  actions.className = 'actions';

  const copyIdBtn = createCopyButton({
    icon: 'copy',
    label: 'Copy ID',
    testId: 'copy-id',
    getValue: () => npub,
    onError: () => setStatus('Could not copy ID.'),
  });
  actions.append(copyIdBtn);

  if (method === 'nsec') {
    const nsec = (identity as StoredSharedLoginNsecIdentity).nsec;
    const copyKeyBtn = createCopyButton({
      icon: 'key',
      label: 'Copy secret key',
      testId: 'copy-secret-key',
      getValue: () => nsec,
      onError: () => setStatus('Could not copy secret key.'),
    });
    actions.append(copyKeyBtn);
  } else {
    const signer = document.createElement('div');
    signer.className = 'identity-signer';
    signer.textContent = method === 'nip46' ? 'Remote signer' : 'Extension';
    if (method === 'nip46') {
      const relayHost = formatRemoteRelays(identity as StoredSharedLoginNip46Identity);
      if (relayHost) {
        const relay = document.createElement('div');
        relay.textContent = relayHost;
        relay.title = relayHost;
        signer.append(relay);
      }
    }
    actions.append(signer);
  }

  if (isActive) {
    const signOutBtn = document.createElement('button');
    signOutBtn.type = 'button';
    signOutBtn.className = 'btn btn-session';
    signOutBtn.dataset.testid = 'sign-out';
    signOutBtn.title = 'Sign out of Iris apps without removing saved accounts';
    setButtonContent(signOutBtn, 'signOut', 'Sign out of apps');
    signOutBtn.addEventListener('click', async () => {
      await vault.signOut();
      setStatus('Signed out (accounts kept).');
      await render({ focusPubkey: identity.pubkey });
    });
    card.append(signOutBtn);
  } else {
    const activateBtn = document.createElement('button');
    activateBtn.type = 'button';
    activateBtn.className = 'btn btn-primary btn-session';
    activateBtn.dataset.testid = 'set-active-identity';
    setButtonContent(activateBtn, 'activate', 'Activate');
    activateBtn.addEventListener('click', async () => {
      await vault.setActiveAccount(identity.pubkey);
      setStatus('');
      await render({ focusPubkey: identity.pubkey });
    });
    card.append(activateBtn);
  }

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'btn btn-danger';
  removeBtn.dataset.testid = 'remove-shared-identity';
  setButtonContent(removeBtn, 'trash', method === 'nip46' ? 'Disconnect' : 'Remove');
  removeBtn.title = removeBtn.textContent;
  removeBtn.addEventListener('click', async () => {
    const confirmMsg = method === 'nsec'
      ? 'Remove this account from this browser? Make sure you have copied your secret key first.'
      : method === 'nip46'
        ? 'Disconnect this remote signer?'
        : 'Remove this browser extension account?';
    if (!window.confirm(confirmMsg)) {
      return;
    }
    await vault.removeIdentity(identity.pubkey);
    setStatus('Account removed from this browser.');
    await render();
  });
  actions.append(removeBtn);

  card.append(actions);
  return card;
}

async function render(options?: { focusPubkey?: string; added?: boolean }): Promise<void> {
  syncExtensionButton();
  const highlightedNpub = getHighlightedNpub();
  const [identities, session] = await Promise.all([
    vault.listStoredIdentities(),
    vault.getSession({ includeExtension: true }),
  ]);
  const activePubkey = session.status === 'active' ? (session.activeAccount?.pubkey ?? null) : null;

  const ordered = [...identities].sort((a, b) => {
    const aNpub = encodeSharedLoginNpub(a.pubkey);
    const bNpub = encodeSharedLoginNpub(b.pubkey);
    const aMatch = highlightedNpub && (highlightedNpub === aNpub || highlightedNpub === a.pubkey) ? 1 : 0;
    const bMatch = highlightedNpub && (highlightedNpub === bNpub || highlightedNpub === b.pubkey) ? 1 : 0;
    if (aMatch !== bMatch) return bMatch - aMatch;
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
    return a.pubkey.localeCompare(b.pubkey);
  });

  const cards = ordered.map((identity) => renderIdentityCard(identity, highlightedNpub, activePubkey));
  listEl.replaceChildren(...cards);
  if (highlightedNpub && !listEl.querySelector('.highlighted')) {
    setStatus('Account not found in this browser.');
  }
  if (cards.length === 0 || options?.added) addAccount.open = cards.length === 0;

  if (options?.focusPubkey) {
    const selector = `[data-pubkey="${options.focusPubkey}"] .btn-session`;
    const nextBtn = listEl.querySelector<HTMLButtonElement>(selector);
    nextBtn?.focus({ preventScroll: !options.added });
  }
}

let importingNsec = false;
let attemptedImportNsec = '';

async function runImportNsec(rawValue: string): Promise<void> {
  const trimmed = rawValue.trim();
  if (!trimmed || importingNsec) return;
  importingNsec = true;
  importErrorEl.textContent = '';
  try {
    const imported = await vault.importNsec(trimmed);
    importNsecInput.value = '';
    attemptedImportNsec = '';
    setStatus(`Added ${resolveIdentityDisplayName(imported)}.`);
    await render({ added: true, focusPubkey: imported.pubkey });
  } catch (error) {
    importErrorEl.textContent = error instanceof Error ? error.message : 'Could not import secret key.';
  } finally {
    importingNsec = false;
  }
}

addAccount.addEventListener('toggle', () => {
  if (addAccount.open) return;
  attemptedImportNsec = '';
  importForm.reset();
  remoteForm?.reset();
  importErrorEl.textContent = '';
  if (remoteErrorEl) remoteErrorEl.textContent = '';
  extensionErrorEl.textContent = '';
});

importNsecInput.addEventListener('input', () => {
  const val = importNsecInput.value;
  const trimmed = val.trim();
  importErrorEl.textContent = '';
  if (trimmed !== attemptedImportNsec) {
    attemptedImportNsec = '';
  }
  if (!trimmed || importingNsec || trimmed === attemptedImportNsec) return;
  if (isImmediateKeyInput(trimmed, { allowPublicKey: false, allowHexKey: true })) {
    attemptedImportNsec = trimmed;
    void runImportNsec(trimmed);
  }
});

importForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  attemptedImportNsec = importNsecInput.value.trim();
  await runImportNsec(importNsecInput.value);
});

remoteForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!remoteBunkerInput || !remoteConnectBtn || !remoteErrorEl || !remoteAuthEl) return;
  const bunker = remoteBunkerInput.value.trim();
  if (!bunker) return;
  remoteErrorEl.textContent = '';
  remoteAuthEl.textContent = 'Waiting for signer…';
  methods.disabled = true;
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
          link.textContent = 'Approve in signer';
          remoteAuthEl.replaceChildren(link);
        } catch {
          // Ignore invalid auth url.
        }
      },
    });
    const imported = await vault.importRemoteSigner(session);
    remoteBunkerInput.value = '';
    remoteAuthEl.textContent = '';
    setStatus(`Connected ${resolveIdentityDisplayName(imported)}.`);
    await render({ added: true, focusPubkey: imported.pubkey });
  } catch (error) {
    remoteAuthEl.textContent = '';
    remoteErrorEl.textContent = error instanceof Error ? error.message : 'Could not connect remote signer.';
  } finally {
    methods.disabled = false;
    remoteConnectBtn.disabled = false;
    remoteBunkerInput.disabled = false;
  }
});

extensionConnectBtn?.addEventListener('click', async () => {
  extensionErrorEl.textContent = '';
  const extension = getLocalExtension();
  if (!extension) {
    extensionErrorEl.textContent = 'No browser extension found.';
    return;
  }
  extensionConnectBtn.disabled = true;
  try {
    const pubkey = await extension.getPublicKey();
    const account = await vault.registerExtension(pubkey);
    setStatus(`Connected ${resolveIdentityDisplayName(account)}.`);
    await render({ added: true, focusPubkey: account.pubkey });
  } catch (error) {
    extensionErrorEl.textContent = error instanceof Error ? error.message : 'Could not connect browser extension.';
  } finally {
    extensionConnectBtn.disabled = false;
  }
});

function isFramedWindow(): boolean {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
}

if (isFramedWindow()) {
  const notice = document.createElement('main');
  notice.style.cssText = 'max-width:480px;margin:64px auto;padding:24px;font-family:system-ui,sans-serif;text-align:center;';
  const heading = document.createElement('h1');
  heading.textContent = 'Open in a top-level tab';
  const body = document.createElement('p');
  body.textContent = 'Account backup cannot be displayed inside an embedded frame.';
  notice.append(heading, body);
  document.body.replaceChildren(notice);
} else {
  window.addEventListener('storage', event => {
    if (!event.key?.startsWith(PROFILE_PREFIX)) return;
    const pubkey = event.key.slice(PROFILE_PREFIX.length);
    for (const card of listEl.querySelectorAll<HTMLElement>('.identity-card')) {
      if (card.dataset.pubkey === pubkey) updateProfile(card);
    }
  });
  window.addEventListener('hashchange', () => {
    setStatus('');
    void render();
  });
  window.addEventListener('load', syncExtensionButton);
  window.setTimeout(syncExtensionButton, 500);

  void render();
}
