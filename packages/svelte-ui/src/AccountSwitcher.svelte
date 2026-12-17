<script module lang="ts">
  export interface AccountSwitcherAccount {
    id: string;
    name: string;
    description?: string;
    badge?: string;
    picture?: string | null;
    avatarKey?: string;
    current?: boolean;
    default?: boolean;
    removable?: boolean;
    removeLabel?: string;
    removeConfirmMessage?: string;
    manageHref?: string;
    manageLabel?: string;
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLInputAttributes } from 'svelte/elements';
  import Avatar from './Avatar.svelte';
  import { classifyImmediateKeyInput } from './authInput';
  import { coolName } from './profile';
  import { sanitizeSafeHref } from './safeHref';

  interface Props {
    accounts?: AccountSwitcherAccount[];
    inputValue?: string;
    inputLabel?: string;
    inputType?: 'text' | 'password';
    inputHelp?: string;
    autoSubmitKey?: boolean;
    allowPublicKey?: boolean;
    allowHexKey?: boolean;
    hexMode?: 'secret' | 'public';
    addLabel?: string;
    addToggleLabel?: string;
    addFormTitle?: string;
    showAddForm?: boolean;
    addFormCollapsible?: boolean;
    addFormOpen?: boolean;
    addBusy?: boolean;
    confirmRemove?: boolean;
    error?: string;
    actionError?: string;
    autocomplete?: HTMLInputAttributes['autocomplete'];
    onInput?: (value: string) => void;
    onAdd?: (value: string) => void | boolean | Promise<void | boolean>;
    onCancelAdd?: () => void;
    onSelect?: (account: AccountSwitcherAccount) => void;
    onRemove?: (account: AccountSwitcherAccount) => void | Promise<void>;
    onCreateProfile?: () => void | Promise<void>;
    createLabel?: string;
    createBusy?: boolean;
    onExtensionLogin?: () => void | Promise<void>;
    extensionLabel?: string;
    extensionAvailable?: boolean;
    onRemoteSignerLogin?: () => void | Promise<void>;
    remoteSignerLabel?: string;
    remoteSignerDisabled?: boolean;
    accountAvatar?: Snippet<[AccountSwitcherAccount]>;
    accountName?: Snippet<[AccountSwitcherAccount]>;
    actions?: Snippet;
    class?: string;
  }

  let {
    accounts = [],
    inputValue = '',
    inputLabel = 'Add profile',
    inputType = 'text',
    inputHelp = '',
    autoSubmitKey = undefined,
    allowPublicKey = false,
    allowHexKey = true,
    hexMode = undefined,
    addLabel = 'Add',
    addToggleLabel = 'Add with key',
    addFormTitle = '',
    showAddForm = true,
    addFormCollapsible = false,
    addFormOpen = $bindable(false),
    addBusy = false,
    confirmRemove = false,
    error = '',
    actionError = '',
    autocomplete = 'off',
    onInput = undefined,
    onAdd = undefined,
    onCancelAdd = undefined,
    onSelect = undefined,
    onRemove = undefined,
    onCreateProfile = undefined,
    createLabel = 'Create profile',
    createBusy = false,
    onExtensionLogin = undefined,
    extensionLabel = 'Sign in with extension',
    extensionAvailable = false,
    onRemoteSignerLogin = undefined,
    remoteSignerLabel = 'Sign in with remote signer',
    remoteSignerDisabled = false,
    accountAvatar = undefined,
    accountName = undefined,
    actions = undefined,
    class: className = '',
  }: Props = $props();

  const inputId = `iris-account-switcher-${Math.random().toString(36).slice(2)}`;
  const helpId = `${inputId}-help`;
  const errorId = `${inputId}-error`;

  let confirmingRemoveId = $state<string | null>(null);
  let removingId = $state<string | null>(null);
  let removeError = $state('');
  let submittingImmediate = $state(false);
  let attemptedAutoKey = '';

  let effectiveAddBusy = $derived(addBusy || submittingImmediate);
  let effectiveAutoSubmitKey = $derived(autoSubmitKey ?? inputType === 'password');
  let describedBy = $derived(
    [inputHelp ? helpId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined,
  );
  let displayedActionError = $derived(actionError || removeError);
  let hasActionButtons = $derived(
    Boolean(onCreateProfile || (extensionAvailable && onExtensionLogin) || onRemoteSignerLogin || actions),
  );

  function resolveAccountName(account: AccountSwitcherAccount): string {
    const explicit = typeof account.name === 'string' ? account.name.trim() : '';
    if (explicit && explicit.toLowerCase() !== 'account') {
      return explicit;
    }
    return coolName(account.avatarKey ?? account.id);
  }

  async function submitValue(value: string): Promise<void> {
    if (effectiveAddBusy) return;
    submittingImmediate = true;
    try {
      const result = await onAdd?.(value);
      if (result === true) {
        attemptedAutoKey = '';
        if (addFormCollapsible) {
          addFormOpen = false;
        }
      }
    } finally {
      submittingImmediate = false;
    }
  }

  function maybeAutoSubmitKey(value: string): void {
    if (!effectiveAutoSubmitKey || effectiveAddBusy || !onAdd) return;
    if (addFormCollapsible && !addFormOpen) return;
    const trimmed = value.trim();
    if (!trimmed || trimmed === attemptedAutoKey) return;
    if (!classifyImmediateKeyInput(trimmed, { allowPublicKey, allowHexKey, hexMode })) return;
    attemptedAutoKey = trimmed;
    void submitValue(trimmed);
  }

  function handleInput(event: Event): void {
    const val = (event.currentTarget as HTMLInputElement).value;
    if (val.trim() !== attemptedAutoKey) {
      attemptedAutoKey = '';
    }
    onInput?.(val);
    maybeAutoSubmitKey(val);
  }

  async function handleSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (effectiveAddBusy) return;
    const input = (event.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>('input');
    const value = input?.value ?? inputValue;
    attemptedAutoKey = value.trim();
    await submitValue(value);
  }

  function handleCancelAdd(): void {
    attemptedAutoKey = '';
    addFormOpen = false;
    onCancelAdd?.();
  }

  $effect(() => {
    if (inputValue) {
      maybeAutoSubmitKey(inputValue);
    } else {
      attemptedAutoKey = '';
    }
  });

  function handleRemoveTrigger(account: AccountSwitcherAccount): void {
    if (removingId) return;
    removeError = '';
    if (confirmRemove && confirmingRemoveId !== account.id) {
      confirmingRemoveId = account.id;
      return;
    }
    void executeRemove(account);
  }

  async function executeRemove(account: AccountSwitcherAccount): Promise<void> {
    if (removingId) return;
    removingId = account.id;
    removeError = '';
    try {
      await onRemove?.(account);
    } catch (err) {
      removeError = err instanceof Error && err.message.trim()
        ? err.message.trim()
        : 'Could not update this profile.';
    } finally {
      removingId = null;
      if (confirmingRemoveId === account.id) {
        confirmingRemoveId = null;
      }
    }
  }
</script>

<div class={`iris-account-switcher ${className}`.trim()}>
  {#if showAddForm && !addFormCollapsible}
    <form class="account-add-form" onsubmit={handleSubmit}>
      <label for={inputId}>
        <span>{inputLabel}</span>
        <input
          id={inputId}
          type={inputType}
          value={inputValue}
          {autocomplete}
          autocapitalize="none"
          spellcheck="false"
          disabled={effectiveAddBusy}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy}
          oninput={handleInput}
        />
      </label>
      <button type="submit" disabled={effectiveAddBusy}>{addLabel}</button>
    </form>

    {#if inputHelp}
      <p class="field-help" id={helpId}>{inputHelp}</p>
    {/if}
    {#if error}
      <p class="field-error" id={errorId} role="alert">{error}</p>
    {/if}
  {/if}

  <div class="account-list">
    {#each accounts as account (account.id)}
      {@const isConfirming = confirmRemove && confirmingRemoveId === account.id}
      {@const isRemoving = removingId === account.id}
      {@const safeManageHref = sanitizeSafeHref(account.manageHref)}
      {@const displayName = resolveAccountName(account)}
      <div class="account-item-wrap">
        <div class="account-row" class:active={account.current} class:confirming={isConfirming} data-testid="account-item">
          <button
            class="account-select-button"
            type="button"
            aria-current={account.current ? 'true' : undefined}
            onclick={() => {
              if (isConfirming) return;
              removeError = '';
              confirmingRemoveId = null;
              onSelect?.(account);
            }}
          >
            {#if accountAvatar}
              <span class="account-row-avatar">{@render accountAvatar(account)}</span>
            {:else}
              <Avatar
                pubkey={account.avatarKey ?? account.id}
                name={displayName}
                picture={account.picture}
                fallbackName={displayName}
                size={32}
                imgProxy={false}
                loadOriginalIfProxyFails={true}
                class="account-row-avatar"
              />
            {/if}
            <span class="account-row-text">
              <strong>
                {#if accountName}
                  {@render accountName(account)}
                {:else}
                  {displayName}
                {/if}
              </strong>
              {#if account.description}
                <small>{account.description}</small>
              {/if}
            </span>
            <span class="account-row-badges">
              {#if account.badge}
                <span class="account-badge">{account.badge}</span>
              {/if}
              {#if account.current}
                <span class="account-current">Current</span>
              {:else if account.default}
                <span class="account-current">Default</span>
              {/if}
            </span>
          </button>

          <div class="account-row-actions">
            {#if safeManageHref && !isConfirming}
              <a
                class="account-manage-link"
                href={safeManageHref}
                target="_blank"
                rel="noopener noreferrer"
              >{account.manageLabel ?? 'Manage'}</a>
            {/if}

            {#if account.removable ?? !account.default}
              {#if isConfirming}
                <button
                  class="account-remove-button danger"
                  type="button"
                  disabled={isRemoving}
                  data-testid="confirm-remove-account"
                  onclick={() => void executeRemove(account)}
                >{isRemoving ? 'Removing…' : (account.removeLabel ?? 'Remove')}</button>
                <button
                  class="account-remove-button"
                  type="button"
                  disabled={isRemoving}
                  data-testid="cancel-remove-account"
                  onclick={() => { confirmingRemoveId = null; }}
                >Cancel</button>
              {:else}
                <button
                  class="account-remove-button"
                  type="button"
                  disabled={isRemoving}
                  data-testid="remove-account"
                  onclick={() => handleRemoveTrigger(account)}
                >{account.removeLabel ?? 'Remove'}</button>
              {/if}
            {/if}
          </div>
        </div>

        {#if isConfirming && account.removeConfirmMessage}
          <p class="account-confirm-note" role="status">{account.removeConfirmMessage}</p>
        {/if}
      </div>
    {/each}
  </div>

  {#if displayedActionError}
    <p class="field-error action-error" role="alert">{displayedActionError}</p>
  {/if}

  {#if hasActionButtons || (showAddForm && addFormCollapsible)}
    <div class="account-actions">
      {#if onCreateProfile}
        <button
          type="button"
          class="account-action-button primary"
          disabled={createBusy}
          data-testid="generate-new-account"
          onclick={() => void onCreateProfile?.()}
        >{createLabel}</button>
      {/if}

      {#if extensionAvailable && onExtensionLogin}
        <button
          type="button"
          class="account-action-button"
          data-testid="extension-login"
          onclick={() => void onExtensionLogin?.()}
        >{extensionLabel}</button>
      {/if}

      {#if onRemoteSignerLogin}
        <button
          type="button"
          class="account-action-button"
          disabled={remoteSignerDisabled}
          data-testid="remote-signer-login"
          onclick={() => void onRemoteSignerLogin?.()}
        >{remoteSignerLabel}</button>
      {/if}

      {#if showAddForm && addFormCollapsible}
        {#if addFormOpen}
          <form class="account-add-card" onsubmit={handleSubmit}>
            {#if addFormTitle}
              <h3 class="account-add-title">{addFormTitle}</h3>
            {/if}
            <label for={inputId}>
              <span>{inputLabel}</span>
              <input
                id={inputId}
                type={inputType}
                value={inputValue}
                {autocomplete}
                autocapitalize="none"
                spellcheck="false"
                disabled={effectiveAddBusy}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={describedBy}
                data-testid="account-key-input"
                oninput={handleInput}
              />
            </label>
            {#if inputHelp}
              <p class="field-help" id={helpId}>{inputHelp}</p>
            {/if}
            {#if error}
              <p class="field-error" id={errorId} role="alert">{error}</p>
            {/if}
            <div class="account-add-card-actions">
              <button type="button" class="account-action-button" disabled={effectiveAddBusy} onclick={handleCancelAdd}>Cancel</button>
              <button type="submit" class="account-action-button primary" disabled={effectiveAddBusy} data-testid="submit-account-key">{addLabel}</button>
            </div>
          </form>
        {:else}
          <button
            type="button"
            class="account-action-button subtle"
            data-testid="add-with-nsec"
            onclick={() => { addFormOpen = true; }}
          >{addToggleLabel}</button>
        {/if}
      {/if}

      {@render actions?.()}
    </div>
  {/if}
</div>

<style>
  .iris-account-switcher {
    display: grid;
    gap: 14px;
    min-width: 0;
  }

  .account-add-form {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 10px;
    align-items: end;
  }

  .account-add-form label,
  .account-add-card label {
    display: grid;
    min-width: 0;
    gap: 6px;
  }

  .account-add-form label span,
  .account-add-card label span {
    color: var(--text-muted, #6e6e73);
    font-size: 0.82rem;
    font-weight: 750;
  }

  .account-add-form input,
  .account-add-card input {
    width: 100%;
    min-width: 0;
    height: 42px;
    padding: 0 12px;
    border: 1px solid var(--line, #d2d2d7);
    border-radius: 999px;
    background: var(--surface-raised, #fff);
    color: var(--text, #1d1d1f);
    font: inherit;
    outline: none;
  }

  .account-add-card input {
    border-radius: 10px;
  }

  .account-add-form input:focus,
  .account-add-card input:focus {
    border-color: var(--accent, #007aff);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #007aff) 18%, transparent);
  }

  .account-add-form button,
  .account-remove-button,
  .account-select-button,
  .account-action-button,
  .account-manage-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 40px;
    border: 0;
    border-radius: 999px;
    background: var(--control-bg, #f5f5f7);
    color: var(--text, #1d1d1f);
    font: inherit;
    font-weight: 700;
    text-decoration: none;
    cursor: pointer;
  }

  .account-add-form button {
    padding: 0 16px;
  }

  .account-add-form button:hover:not(:disabled),
  .account-remove-button:hover:not(:disabled),
  .account-select-button:hover:not(:disabled),
  .account-action-button:hover:not(:disabled),
  .account-manage-link:hover {
    background: var(--control-hover, #e8e8ed);
  }

  .account-add-form button:disabled,
  .account-remove-button:disabled,
  .account-action-button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  .field-help {
    margin: 0;
    color: var(--text-muted, #6e6e73);
    font-size: 0.8rem;
  }

  .field-error {
    margin: 0;
    color: var(--danger-text, #d93025);
    font-size: 0.82rem;
    font-weight: 650;
  }

  .action-error {
    text-align: center;
  }

  .account-list {
    display: grid;
    gap: 8px;
  }

  .account-item-wrap {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  .account-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: center;
    padding: 6px;
    border: 1px solid var(--control-border, transparent);
    border-radius: 16px;
    background: var(--surface, #fff);
    transition: border-color 140ms ease, background-color 140ms ease;
  }

  .account-row.active {
    border-color: color-mix(in srgb, var(--accent, #007aff) 34%, var(--control-border, transparent));
    background: var(--control-selected-bg, #e8f2ff);
  }

  .account-select-button {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px;
    min-width: 0;
    min-height: 44px;
    padding: 4px 10px;
    border-radius: 12px;
    background: transparent;
    text-align: left;
  }

  .account-row-avatar {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .account-row-text {
    display: grid;
    min-width: 0;
    gap: 2px;
  }

  .account-row-text strong,
  .account-row-text small {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .account-row-text small {
    color: var(--text-muted, #6e6e73);
    font-size: 0.78rem;
  }

  .account-row-badges {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .account-current,
  .account-badge {
    border-radius: 999px;
    padding: 4px 8px;
    font-size: 0.72rem;
    font-weight: 800;
    white-space: nowrap;
  }

  .account-current {
    background: color-mix(in srgb, currentColor 8%, transparent);
    color: var(--accent-text, var(--accent, #007aff));
  }

  .account-badge {
    background: color-mix(in srgb, var(--text-muted, #6e6e73) 14%, transparent);
    color: var(--text-muted, #6e6e73);
  }

  .account-row-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding-right: 4px;
  }

  .account-remove-button,
  .account-manage-link {
    padding: 0 12px;
    min-height: 34px;
    font-size: 0.82rem;
    font-weight: 650;
    color: var(--text-muted, #6e6e73);
    white-space: nowrap;
  }

  .account-remove-button.danger {
    background: color-mix(in srgb, var(--danger-text, #d93025) 14%, transparent);
    color: var(--danger-text, #d93025);
  }

  .account-remove-button.danger:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger-text, #d93025) 22%, transparent);
  }

  .account-confirm-note {
    margin: 0;
    padding: 0 14px;
    color: var(--text-muted, #6e6e73);
    font-size: 0.78rem;
  }

  .account-actions {
    display: grid;
    gap: 8px;
  }

  .account-action-button {
    width: 100%;
    padding: 0 16px;
    min-height: 42px;
    border: 1px solid var(--control-border, transparent);
    border-radius: 10px;
    font-size: 0.92rem;
  }

  .account-action-button.primary {
    border-color: transparent;
    background: var(--accent, #007aff);
    color: var(--accent-contrast, #fff);
  }

  .account-action-button.primary:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent, #007aff) 88%, #000);
  }

  .account-action-button.subtle {
    border-color: transparent;
    background: transparent;
    color: var(--text-muted, #6e6e73);
  }

  .account-action-button.subtle:hover:not(:disabled) {
    background: var(--control-bg, #f5f5f7);
    color: var(--text, #1d1d1f);
  }

  .account-add-card {
    display: grid;
    gap: 10px;
    padding: 14px;
    border: 1px solid var(--control-border, var(--line, #d2d2d7));
    border-radius: 12px;
    background: var(--surface, #fff);
  }

  .account-add-title {
    margin: 0;
    font-size: 0.96rem;
    font-weight: 700;
    color: var(--text, #1d1d1f);
  }

  .account-add-card-actions {
    display: flex;
    gap: 8px;
  }

  .account-add-card-actions .account-action-button {
    width: auto;
    min-height: 38px;
    padding: 0 16px;
  }

  @media (prefers-color-scheme: dark) {
    .account-add-form input,
    .account-add-card input {
      border-color: var(--line, transparent);
      background: var(--surface-raised, #1c1c1e);
    }

    .account-row,
    .account-add-card {
      border-color: var(--control-border, transparent);
      background: var(--surface, #171719);
    }
  }

  @media (max-width: 540px) {
    .account-add-form,
    .account-row {
      grid-template-columns: minmax(0, 1fr);
    }

    .account-row {
      border-radius: 16px;
    }

    .account-select-button {
      grid-template-columns: auto minmax(0, 1fr);
    }

    .account-row-badges {
      justify-self: start;
      grid-column: 2;
    }

    .account-row-actions {
      justify-self: start;
      padding: 0 12px 4px;
    }
  }
</style>
