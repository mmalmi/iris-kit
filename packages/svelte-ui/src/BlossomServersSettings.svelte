<script lang="ts">
  import SettingsGroup from './SettingsGroup.svelte';
  import SettingsGroupItem from './SettingsGroupItem.svelte';
  import {
    areBlossomServersDefault,
    formatBlossomBytes,
    formatBlossomFailureSummary,
    formatBlossomHostLabel,
    formatBlossomPublishStatusMessage,
    getBlossomServerHealth,
    getPublishableWriteBlossomUrls,
    normalizeBlossomServerUrl,
    partitionDiscoveredBlossomServers,
    type BlossomPublishResult,
    type BlossomServerItem,
    type BlossomServerUsage,
  } from './blossomServersSettings';

  interface Props {
    title?: string;
    description?: string;
    servers: readonly BlossomServerItem[];
    defaultServers?: readonly BlossomServerItem[];
    managedServers?: readonly BlossomServerItem[];
    discoveredServers?: readonly string[];
    discoverOwnServers?: boolean;
    usageByUrl?: ReadonlyMap<string, BlossomServerUsage> | Readonly<Record<string, BlossomServerUsage>>;
    canPublish?: boolean;
    publishIncludeReadOnly?: boolean;
    allowLoopbackHttp?: boolean;
    testId?: string;
    onAddServer?: (url: string) => void;
    onRemoveServer?: (url: string) => void;
    onToggleRead?: (url: string, read: boolean) => void;
    onToggleWrite?: (url: string, write: boolean) => void;
    onResetDefaults?: () => void;
    onToggleDiscoverOwnServers?: (enabled: boolean) => void;
    onPublishServers?: (urls: string[]) => Promise<BlossomPublishResult | void> | BlossomPublishResult | void;
    onRemoveDiscoveredServer?: (url: string) => Promise<BlossomPublishResult | void> | BlossomPublishResult | void;
  }

  let {
    title = 'Blossom servers',
    description = 'File servers for uploads and content fallback.',
    servers,
    defaultServers = undefined,
    managedServers = [],
    discoveredServers = [],
    discoverOwnServers = true,
    usageByUrl = undefined,
    canPublish = undefined,
    publishIncludeReadOnly = false,
    allowLoopbackHttp = false,
    testId = 'settings-blossom-section',
    onAddServer = undefined,
    onRemoveServer = undefined,
    onToggleRead = undefined,
    onToggleWrite = undefined,
    onResetDefaults = undefined,
    onToggleDiscoverOwnServers = undefined,
    onPublishServers = undefined,
    onRemoveDiscoveredServer = undefined,
  }: Props = $props();

  let newServerUrl = $state('');
  let addError = $state('');
  let publishing = $state(false);
  let removingDiscoveredUrl = $state<string | null>(null);
  let publishStatus = $state<{ ok: boolean; message: string } | null>(null);

  let normalizedUsageMap = $derived.by(() => {
    const map = new Map<string, BlossomServerUsage>();
    if (!usageByUrl) return map;
    const entries = usageByUrl instanceof Map
      ? Array.from(usageByUrl.entries())
      : Object.entries(usageByUrl);
    for (const [key, value] of entries) {
      if (!value) continue;
      const norm = normalizeBlossomServerUrl(value.url || key) ?? key.trim().replace(/\/+$/, '');
      if (norm) map.set(norm, value);
    }
    return map;
  });

  let discoveredPartition = $derived(
    partitionDiscoveredBlossomServers(servers, discoveredServers, { allowLoopbackHttp }),
  );

  let publishableUrls = $derived(
    getPublishableWriteBlossomUrls(servers, {
      allowLoopbackHttp,
      includeReadOnly: publishIncludeReadOnly,
    }),
  );

  let isCustomized = $derived(!areBlossomServersDefault(servers, defaultServers));
  let showPublishAction = $derived(Boolean(onPublishServers) && canPublish !== false);
  let showDiscoveredSection = $derived(
    Boolean(onToggleDiscoverOwnServers) || discoveredPartition.uniqueDiscovered.length > 0,
  );
  let showAddForm = $derived(Boolean(onAddServer));
  let showFooter = $derived(showPublishAction || (Boolean(onResetDefaults) && isCustomized));

  function lookupUsage(url: string): BlossomServerUsage | undefined {
    const norm = normalizeBlossomServerUrl(url) ?? url.trim().replace(/\/+$/, '');
    return normalizedUsageMap.get(norm);
  }

  function isMatchedInNostr(url: string): boolean {
    const norm = normalizeBlossomServerUrl(url) ?? url.trim().replace(/\/+$/, '');
    return discoveredPartition.matchedConfiguredUrls.has(norm);
  }

  function usageSummary(usage: BlossomServerUsage | undefined): string {
    if (!usage) return '';
    const sent = usage.bytesSent ?? 0;
    const recv = usage.bytesReceived ?? 0;
    if (sent <= 0 && recv <= 0) return '';
    return `↑ ${formatBlossomBytes(sent)} · ↓ ${formatBlossomBytes(recv)}`;
  }

  function handleAddSubmit(): void {
    if (!onAddServer) return;
    const normalized = normalizeBlossomServerUrl(newServerUrl);
    if (!normalized) {
      addError = 'Enter a valid http(s) Blossom server URL.';
      return;
    }
    const alreadyExists = servers.some(
      (server) => (normalizeBlossomServerUrl(server.url) ?? server.url.trim().replace(/\/+$/, '')) === normalized,
    );
    if (alreadyExists) {
      addError = 'Server is already configured.';
      return;
    }
    addError = '';
    onAddServer(normalized);
    newServerUrl = '';
  }

  async function handlePublish(): Promise<void> {
    if (!onPublishServers || publishing || publishableUrls.length === 0) return;
    publishing = true;
    publishStatus = null;
    try {
      const result = await onPublishServers([...publishableUrls]);
      const message = result
        ? formatBlossomPublishStatusMessage(result)
        : `Published ${publishableUrls.length} server${publishableUrls.length === 1 ? '' : 's'} to Nostr (kind 10063).`;
      publishStatus = { ok: true, message };
    } catch (err) {
      publishStatus = {
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to publish Blossom server list.',
      };
    } finally {
      publishing = false;
    }
  }

  async function handleRemoveDiscovered(url: string): Promise<void> {
    if (!onRemoveDiscoveredServer || removingDiscoveredUrl) return;
    removingDiscoveredUrl = url;
    publishStatus = null;
    try {
      const result = await onRemoveDiscoveredServer(url);
      if (result) {
        publishStatus = { ok: true, message: formatBlossomPublishStatusMessage(result) };
      }
    } catch (err) {
      publishStatus = {
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to update Nostr Blossom server list.',
      };
    } finally {
      removingDiscoveredUrl = null;
    }
  }
</script>

<div class="iris-blossom-settings" data-testid={testId}>
  <SettingsGroup {title}>
    {#if description}
      <SettingsGroupItem
        isLast={managedServers.length === 0 && servers.length === 0 && !showDiscoveredSection && !showAddForm && !showFooter}
      >
        <p class="blossom-description">{description}</p>
      </SettingsGroupItem>
    {/if}

    {#each managedServers as server, idx (server.url)}
      {@const usage = lookupUsage(server.url)}
      {@const health = getBlossomServerHealth(usage)}
      {@const failureText = formatBlossomFailureSummary(usage)}
      {@const bytesText = usageSummary(usage)}
      <SettingsGroupItem
        testId="settings-blossom-managed-row"
        isLast={idx === managedServers.length - 1 && servers.length === 0 && !showDiscoveredSection && !showAddForm && !showFooter}
      >
        <div class="server-row">
          <div class="server-main">
            <div class="server-title-row">
              <span class={`status-dot status-${health}`} aria-hidden="true"></span>
              <span class="server-url" title={server.url}>{formatBlossomHostLabel(server.url)}</span>
              <span class="server-badge">Local</span>
            </div>
            {#if server.note || bytesText}
              <div class="server-meta">
                {#if server.note}<span>{server.note}</span>{/if}
                {#if bytesText}<span class="server-bytes">{bytesText}</span>{/if}
              </div>
            {/if}
            {#if failureText}
              <p class="server-error" role="status" data-testid="settings-blossom-server-error">{failureText}</p>
            {/if}
          </div>
        </div>
      </SettingsGroupItem>
    {/each}

    {#each servers as server, idx (server.url)}
      {@const usage = lookupUsage(server.url)}
      {@const health = getBlossomServerHealth(usage)}
      {@const failureText = formatBlossomFailureSummary(usage)}
      {@const bytesText = usageSummary(usage)}
      {@const inNostr = isMatchedInNostr(server.url)}
      <SettingsGroupItem
        testId="settings-blossom-row"
        isLast={idx === servers.length - 1 && !showDiscoveredSection && !showAddForm && !showFooter}
      >
        <div class="server-row" data-server-url={server.url}>
          <div class="server-main">
            <div class="server-title-row">
              <span class={`status-dot status-${health}`} aria-hidden="true"></span>
              <span class="server-url" title={server.url}>{formatBlossomHostLabel(server.url)}</span>
              {#if inNostr}
                <span class="server-badge server-badge-nostr" data-testid="settings-blossom-nostr-badge">Nostr</span>
              {/if}
            </div>
            {#if server.note || bytesText}
              <div class="server-meta">
                {#if server.note}<span>{server.note}</span>{/if}
                {#if bytesText}<span class="server-bytes">{bytesText}</span>{/if}
              </div>
            {/if}
            {#if failureText}
              <p class="server-error" role="status" data-testid="settings-blossom-server-error">{failureText}</p>
            {/if}
            {#if onToggleRead || onToggleWrite}
              <div class="server-controls">
                {#if onToggleRead}
                  <label class="server-checkbox">
                    <input
                      type="checkbox"
                      data-testid="settings-blossom-read"
                      checked={server.read !== false}
                      onchange={(event) => onToggleRead?.(server.url, event.currentTarget.checked)}
                    />
                    <span>Read</span>
                  </label>
                {/if}
                {#if onToggleWrite}
                  <label class="server-checkbox">
                    <input
                      type="checkbox"
                      data-testid="settings-blossom-write"
                      checked={server.write === true}
                      onchange={(event) => onToggleWrite?.(server.url, event.currentTarget.checked)}
                    />
                    <span>Write</span>
                  </label>
                {/if}
              </div>
            {/if}
          </div>

          {#if onRemoveServer}
            <button
              type="button"
              class="remove-button"
              data-testid="settings-blossom-remove"
              aria-label={`Remove ${server.url}`}
              title={`Remove ${server.url}`}
              onclick={() => onRemoveServer?.(server.url)}
            >×</button>
          {/if}
        </div>
      </SettingsGroupItem>
    {:else}
      {#if managedServers.length === 0}
        <SettingsGroupItem isLast={!showDiscoveredSection && !showAddForm && !showFooter}>
          <p class="blossom-muted">No local Blossom servers configured.</p>
        </SettingsGroupItem>
      {/if}
    {/each}

    {#if showDiscoveredSection}
      <SettingsGroupItem
        testId="settings-blossom-discovered-section"
        isLast={!showAddForm && !showFooter}
      >
        <div class="discovered-section">
          <div class="discovered-header">
            <div class="discovered-title-row">
              <span class="section-key">Discovered from Nostr (kind 10063)</span>
              {#if discoveredPartition.uniqueDiscovered.length > 0}
                <span class="server-badge" data-testid="settings-blossom-discovered-count">
                  {discoveredPartition.uniqueDiscovered.length}
                </span>
              {/if}
            </div>
            {#if onToggleDiscoverOwnServers}
              <label class="server-checkbox discover-toggle">
                <input
                  type="checkbox"
                  data-testid="settings-blossom-discover-toggle"
                  checked={discoverOwnServers}
                  onchange={(event) => onToggleDiscoverOwnServers?.(event.currentTarget.checked)}
                />
                <span>Use for writes</span>
              </label>
            {/if}
          </div>

          {#if discoveredPartition.uniqueDiscovered.length > 0}
            <div class="discovered-list" class:paused={!discoverOwnServers}>
              {#each discoveredPartition.uniqueDiscovered as url (url)}
                {@const usage = lookupUsage(url)}
                {@const health = discoverOwnServers ? getBlossomServerHealth(usage) : 'idle'}
                {@const failureText = formatBlossomFailureSummary(usage)}
                {@const bytesText = usageSummary(usage)}
                <div class="discovered-row" data-testid="settings-blossom-discovered-row" data-server-url={url}>
                  <div class="server-main">
                    <div class="server-title-row">
                      <span class={`status-dot status-${health}`} aria-hidden="true"></span>
                      <span class="server-url" title={url}>{formatBlossomHostLabel(url)}</span>
                      <span class="server-badge server-badge-nostr">Discovered</span>
                    </div>
                    <div class="server-meta">
                      <span>{discoverOwnServers ? 'Read · Write' : 'Paused'}</span>
                      {#if bytesText}<span class="server-bytes">{bytesText}</span>{/if}
                    </div>
                    {#if failureText}
                      <p class="server-error" role="status" data-testid="settings-blossom-server-error">{failureText}</p>
                    {/if}
                  </div>

                  {#if onRemoveDiscoveredServer}
                    <button
                      type="button"
                      class="remove-button"
                      data-testid="settings-blossom-discovered-remove"
                      disabled={removingDiscoveredUrl !== null}
                      aria-label={`Remove ${url} from Nostr Blossom list`}
                      title="Remove from your published Nostr Blossom list (kind 10063)"
                      onclick={() => void handleRemoveDiscovered(url)}
                    >×</button>
                  {/if}
                </div>
              {/each}
            </div>
          {:else}
            <p class="blossom-muted" data-testid="settings-blossom-discovered-empty">
              {#if !discoverOwnServers}
                Nostr Blossom discovery is off. Uploads use only the servers configured above.
              {:else if discoveredPartition.matchedConfiguredUrls.size > 0}
                All servers from your Nostr Blossom list are already listed above.
              {:else}
                No extra servers found in your Nostr Blossom list yet.
              {/if}
            </p>
          {/if}
        </div>
      </SettingsGroupItem>
    {/if}

    {#if showAddForm}
      <SettingsGroupItem isLast={!showFooter}>
        <form
          class="add-form"
          onsubmit={(event) => {
            event.preventDefault();
            handleAddSubmit();
          }}
        >
          <input
            type="text"
            class="url-input"
            data-testid="settings-blossom-input"
            aria-label="Add Blossom server URL"
            placeholder="https://blossom.example.com"
            value={newServerUrl}
            oninput={(event) => {
              newServerUrl = event.currentTarget.value;
              if (addError) addError = '';
            }}
          />
          <button type="submit" class="primary-button" data-testid="settings-blossom-add">Add</button>
        </form>
        {#if addError}
          <p class="server-error add-error" role="alert" data-testid="settings-blossom-add-error">{addError}</p>
        {/if}
      </SettingsGroupItem>
    {/if}

    {#if showFooter}
      <SettingsGroupItem isLast={true}>
        <div class="footer-stack">
          <div class="footer-actions">
            {#if showPublishAction}
              <button
                type="button"
                class="chip-button"
                data-testid="publish-blossom-list-button"
                disabled={publishing || publishableUrls.length === 0}
                title="Publish your public HTTPS write servers to Nostr (BUD-03 kind 10063), preserving existing servers"
                onclick={() => void handlePublish()}
              >
                {publishing ? 'Publishing…' : 'Publish write servers to Nostr'}
              </button>
            {/if}
            {#if onResetDefaults && isCustomized}
              <button
                type="button"
                class="chip-button"
                data-testid="settings-blossom-reset"
                onclick={() => onResetDefaults?.()}
              >
                Reset defaults
              </button>
            {/if}
          </div>
          {#if publishStatus}
            <p
              class={publishStatus.ok ? 'publish-ok' : 'server-error'}
              role="status"
              data-testid="publish-blossom-list-status"
            >
              {publishStatus.message}
            </p>
          {/if}
        </div>
      </SettingsGroupItem>
    {/if}
  </SettingsGroup>
</div>

<style>
  .blossom-description,
  .blossom-muted {
    margin: 0;
    font-size: 0.8rem;
    line-height: 1.4;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 65%, transparent));
  }

  .server-row,
  .discovered-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.75rem;
    min-width: 0;
  }

  .server-main {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
    flex: 1;
  }

  .server-title-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .status-dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 9999px;
    flex: none;
    background: color-mix(in srgb, currentColor 35%, transparent);
  }

  .status-ok {
    background: #10b981;
  }

  .status-error {
    background: #ef4444;
  }

  .server-url {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.9rem;
    font-weight: 500;
  }

  .server-badge {
    flex: none;
    padding: 0.1rem 0.45rem;
    border-radius: 9999px;
    background: var(--iris-control, color-mix(in srgb, currentColor 12%, transparent));
    color: inherit;
    font-size: 0.68rem;
    font-weight: 600;
    line-height: 1.25;
  }

  .server-badge-nostr {
    background: color-mix(in srgb, #8b5cf6 20%, transparent);
  }

  .server-meta {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
    font-size: 0.76rem;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 65%, transparent));
  }

  .server-bytes {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }

  .server-controls {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding-top: 0.15rem;
  }

  .server-checkbox {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.78rem;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 75%, transparent));
    cursor: pointer;
    user-select: none;
  }

  .server-checkbox input {
    accent-color: var(--iris-accent, #8b5cf6);
  }

  .discovered-section {
    display: grid;
    gap: 0.6rem;
    min-width: 0;
  }

  .discovered-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .discovered-title-row {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }

  .section-key {
    font-size: 0.72rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.025em;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 62%, transparent));
  }

  .discovered-list {
    display: grid;
    gap: 0.6rem;
    min-width: 0;
  }

  .discovered-list.paused {
    opacity: 0.6;
  }

  .add-form {
    display: flex;
    gap: 0.5rem;
    min-width: 0;
  }

  .url-input {
    min-width: 0;
    flex: 1;
    padding: 0.45rem 0.65rem;
    border: 0;
    border-radius: 0.5rem;
    background: var(--iris-control, color-mix(in srgb, currentColor 10%, transparent));
    color: inherit;
    font-size: 0.84rem;
  }

  .url-input::placeholder {
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 45%, transparent));
  }

  .primary-button {
    flex: none;
    padding: 0.45rem 0.9rem;
    border: 0;
    border-radius: 0.5rem;
    background: var(--iris-solid, currentColor);
    color: var(--iris-on-solid, #000);
    font-size: 0.82rem;
    font-weight: 700;
    cursor: pointer;
  }

  .chip-button {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    flex: none;
    padding: 0.35rem 0.75rem;
    border: 0;
    border-radius: 9999px;
    background: var(--iris-control, color-mix(in srgb, currentColor 12%, transparent));
    color: inherit;
    font-size: 0.76rem;
    font-weight: 600;
    line-height: 1.25;
    cursor: pointer;
  }

  .chip-button:hover:not(:disabled) {
    background: var(--iris-settings-row-hover, color-mix(in srgb, currentColor 16%, transparent));
  }

  .chip-button:disabled,
  .remove-button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .remove-button {
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    flex: none;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 60%, transparent));
    font-size: 1.05rem;
    line-height: 1;
    cursor: pointer;
  }

  .remove-button:hover:not(:disabled) {
    background: var(--iris-settings-row-hover, color-mix(in srgb, currentColor 10%, transparent));
    color: inherit;
  }

  .footer-stack {
    display: grid;
    gap: 0.5rem;
  }

  .footer-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .server-error {
    margin: 0;
    font-size: 0.78rem;
    color: #ef4444;
  }

  .add-error {
    margin-top: 0.45rem;
  }

  .publish-ok {
    margin: 0;
    font-size: 0.78rem;
    color: #10b981;
  }

  .url-input:focus-visible,
  .primary-button:focus-visible,
  .chip-button:focus-visible,
  .remove-button:focus-visible {
    outline: 2px solid var(--iris-settings-focus, #8b5cf6);
    outline-offset: 2px;
  }
</style>
