<script lang="ts">
  import SettingsGroup from './SettingsGroup.svelte';
  import SettingsGroupItem from './SettingsGroupItem.svelte';
  import {
    areHashtreeIndexersDefault,
    areHashtreeIndexRefsDefault,
    DEFAULT_HASHTREE_EXPLORER_BASE_URL,
    formatHashtreeIndexAge,
    formatHashtreeIndexerShort,
    formatHashtreeIndexRefShort,
    hashtreeIndexExplorerUrl,
    hashtreeIndexSourceLabel,
    hashtreeIndexStatusLabel,
    normalizeHashtreeIndexerNpub,
    normalizeHashtreeIndexRef,
    type HashtreeIndexEntry,
  } from './hashtreeIndexSettings';

  interface Props {
    title?: string;
    entries: readonly HashtreeIndexEntry[];
    indexers?: readonly string[];
    defaultIndexers?: readonly string[];
    indexersLabel?: string;
    indexersDescription?: string;
    testId?: string;
    explorerBaseUrl?: string;
    refreshingIds?: ReadonlySet<string> | readonly string[];
    nowMs?: number;
    onChangeIndexers?: (npubs: string[]) => void;
    onResetIndexers?: () => void;
    onChangeRefs?: (id: string, refs: string[]) => void;
    onResetEntry?: (id: string) => void;
    onResetAll?: () => void;
    onRefreshEntry?: (id: string) => void | Promise<void>;
    onRefreshAll?: () => void | Promise<void>;
  }

  let {
    title = 'Hashtree indexes',
    entries,
    indexers = undefined,
    defaultIndexers = undefined,
    indexersLabel = 'Indexers',
    indexersDescription = 'Primary indexer supplies core catalogs; additional indexers expand search.',
    testId = 'settings-hashtree-indexes',
    explorerBaseUrl = DEFAULT_HASHTREE_EXPLORER_BASE_URL,
    refreshingIds = undefined,
    nowMs = Date.now(),
    onChangeIndexers = undefined,
    onResetIndexers = undefined,
    onChangeRefs = undefined,
    onResetEntry = undefined,
    onResetAll = undefined,
    onRefreshEntry = undefined,
    onRefreshAll = undefined,
  }: Props = $props();

  let expandedIds = $state<Record<string, boolean>>({});
  let draftInputs = $state<Record<string, string>>({});
  let inputErrors = $state<Record<string, string>>({});
  let indexerDraft = $state('');
  let indexerError = $state('');

  let refreshingSet = $derived.by(() => {
    if (!refreshingIds) return new Set<string>();
    return refreshingIds instanceof Set ? refreshingIds : new Set(refreshingIds);
  });

  let indexersCustomized = $derived(
    indexers ? !areHashtreeIndexersDefault(indexers, defaultIndexers) : false,
  );

  let entriesCustomized = $derived(
    entries.some((entry) => !areHashtreeIndexRefsDefault(entry.refs, entry.defaultRefs)),
  );

  let anyCustomized = $derived(indexersCustomized || entriesCustomized);

  let anyRefreshing = $derived(refreshingSet.size > 0);

  let hasResetAction = $derived(Boolean((onResetAll || onResetIndexers) && anyCustomized));

  let showFooter = $derived(Boolean(onRefreshAll || hasResetAction));

  function isExpanded(id: string): boolean {
    return expandedIds[id] === true;
  }

  function toggleExpanded(id: string): void {
    expandedIds = { ...expandedIds, [id]: !isExpanded(id) };
  }

  function updateDraft(id: string, value: string): void {
    draftInputs = { ...draftInputs, [id]: value };
    if (inputErrors[id]) {
      inputErrors = { ...inputErrors, [id]: '' };
    }
  }

  function submitIndexer(): void {
    if (!onChangeIndexers || !indexers) return;
    const normalized = normalizeHashtreeIndexerNpub(indexerDraft);
    if (!normalized) {
      indexerError = 'Enter a valid indexer npub1...';
      return;
    }
    if (indexers.includes(normalized)) {
      indexerError = 'Indexer already added.';
      return;
    }
    onChangeIndexers([...indexers, normalized]);
    indexerDraft = '';
    indexerError = '';
  }

  function removeIndexer(targetNpub: string): void {
    if (!onChangeIndexers || !indexers) return;
    const nextIndexers = indexers.filter((npub) => npub !== targetNpub);
    if (nextIndexers.length === 0) {
      return;
    }
    indexerError = '';
    onChangeIndexers(nextIndexers);
  }

  function submitRef(entry: HashtreeIndexEntry): void {
    if (!onChangeRefs) return;
    const raw = (draftInputs[entry.id] ?? '').trim();
    const normalized = normalizeHashtreeIndexRef(raw);
    if (!normalized) {
      inputErrors = {
        ...inputErrors,
        [entry.id]: 'Enter npub1.../tree or nhash1... (optionally prefixed with htree://).',
      };
      return;
    }
    const nextRefs = entry.multiRef
      ? [...new Set([...entry.refs, normalized])]
      : [normalized];
    onChangeRefs(entry.id, nextRefs);
    draftInputs = { ...draftInputs, [entry.id]: '' };
    inputErrors = { ...inputErrors, [entry.id]: '' };
  }

  function removeRef(entry: HashtreeIndexEntry, targetRef: string): void {
    if (!onChangeRefs) return;
    const nextRefs = entry.refs.filter((ref) => ref !== targetRef);
    if (nextRefs.length === 0) {
      return;
    }
    onChangeRefs(entry.id, nextRefs);
  }

  function handleResetFooter(): void {
    indexerError = '';
    if (onResetAll) {
      onResetAll();
    } else if (onResetIndexers) {
      onResetIndexers();
    }
  }

  function summaryText(entry: HashtreeIndexEntry): string {
    const parts = [hashtreeIndexStatusLabel(entry.status)];
    if (entry.summaryStat) {
      parts.push(entry.summaryStat);
    }
    if (entry.updatedAt) {
      parts.push(formatHashtreeIndexAge(entry.updatedAt, nowMs));
    }
    if (entry.multiRef && entry.refs.length > 1) {
      parts.push(indexers ? `${entry.refs.length} indexers` : `${entry.refs.length} refs`);
    }
    return parts.join(' · ');
  }

  function rootMetaText(entry: HashtreeIndexEntry): string {
    const parts: string[] = [];
    const sourceLabel = hashtreeIndexSourceLabel(entry.source);
    if (sourceLabel) {
      parts.push(sourceLabel);
    }
    if (entry.updatedAt) {
      parts.push(`updated ${formatHashtreeIndexAge(entry.updatedAt, nowMs).toLowerCase()}`);
    }
    return parts.join(' · ');
  }
</script>

<div class="iris-htree-indexes" data-testid={testId}>
  <SettingsGroup {title}>
    {#if indexers && indexers.length > 0}
      <SettingsGroupItem isLast={entries.length === 0 && !showFooter} testId="hashtree-indexers-section">
        <div class="indexers-section">
          <div class="indexers-header">
            <span class="index-label">{indexersLabel}</span>
            {#if indexersCustomized}
              <span class="index-badge" data-testid="hashtree-indexers-custom-badge">Custom</span>
            {/if}
          </div>
          {#if indexersDescription}
            <p class="index-description">{indexersDescription}</p>
          {/if}

          <div class="refs-list">
            {#each indexers as npub, idx (npub)}
              {@const npubHref = hashtreeIndexExplorerUrl(npub, explorerBaseUrl)}
              <div class="ref-row" data-testid="hashtree-indexer-row" data-npub={npub}>
                <div class="indexer-main">
                  {#if npubHref}
                    <a
                      class="detail-code ref-link"
                      href={npubHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={npubHref}
                      data-testid="hashtree-indexer-link"
                    >
                      <span class="ref-link-text">{formatHashtreeIndexerShort(npub)}</span>
                      <span class="ref-link-arrow" aria-hidden="true">↗</span>
                    </a>
                  {:else}
                    <code class="detail-code ref-code" title={npub}>{formatHashtreeIndexerShort(npub)}</code>
                  {/if}
                  {#if indexers.length > 1 && idx === 0}
                    <span class="index-badge" data-testid="hashtree-indexer-primary-badge">Primary</span>
                  {/if}
                </div>
                {#if onChangeIndexers && indexers.length > 1}
                  <button
                    type="button"
                    class="index-remove-button"
                    data-testid="hashtree-indexer-remove"
                    aria-label={`Remove ${npub}`}
                    title={`Remove ${npub}`}
                    onclick={() => removeIndexer(npub)}
                  >×</button>
                {/if}
              </div>
            {/each}
          </div>

          {#if onChangeIndexers}
            <form
              class="ref-form"
              onsubmit={(event) => {
                event.preventDefault();
                submitIndexer();
              }}
            >
              <input
                type="text"
                class="ref-input"
                data-testid="hashtree-indexer-input"
                aria-label="Add indexer npub"
                placeholder="Add indexer npub1..."
                value={indexerDraft}
                oninput={(event) => {
                  indexerDraft = event.currentTarget.value;
                  if (indexerError) indexerError = '';
                }}
              />
              <button
                type="submit"
                class="index-primary-button"
                data-testid="hashtree-indexer-submit"
              >Add</button>
            </form>
            {#if indexerError}
              <p class="index-error" role="alert" data-testid="hashtree-indexer-error">{indexerError}</p>
            {/if}
          {/if}
        </div>
      </SettingsGroupItem>
    {/if}

    {#each entries as entry, index (entry.id)}
      {@const expanded = isExpanded(entry.id)}
      {@const customized = !areHashtreeIndexRefsDefault(entry.refs, entry.defaultRefs)}
      {@const showEntryCustomBadge = customized && (!indexers || !indexersCustomized)}
      {@const refreshing = refreshingSet.has(entry.id)}
      {@const isLastItem = !showFooter && index === entries.length - 1}
      {@const rootHref = hashtreeIndexExplorerUrl(entry.rootNhash, explorerBaseUrl)}
      <SettingsGroupItem isLast={isLastItem} testId="hashtree-index-row">
        <div
          class="index-item"
          data-index-id={entry.id}
          data-status={entry.status}
          data-source={entry.source ?? 'none'}
        >
          <button
            type="button"
            class="index-summary-button"
            aria-expanded={expanded}
            data-testid={`hashtree-index-toggle-${entry.id}`}
            onclick={() => toggleExpanded(entry.id)}
          >
            <span class="index-summary-main">
              <span class="index-title-row">
                <span class={`status-dot status-${entry.status}`} aria-hidden="true"></span>
                <span class="index-label">{entry.label}</span>
                {#if showEntryCustomBadge}
                  <span class="index-badge" data-testid="hashtree-index-custom-badge">Custom</span>
                {/if}
              </span>
              <span class="index-subtitle" data-testid="hashtree-index-summary">{summaryText(entry)}</span>
            </span>
            <span class="chevron" class:expanded aria-hidden="true">›</span>
          </button>

          {#if expanded}
            {@const rootMeta = rootMetaText(entry)}
            <div class="index-details" data-testid={`hashtree-index-details-${entry.id}`}>
              {#if entry.description}
                <p class="index-description">{entry.description}</p>
              {/if}

              {#if entry.error}
                <p class="index-error" role="status">{entry.error}</p>
              {/if}

              {#if rootHref}
                <div class="detail-row">
                  <div class="detail-meta">
                    <span class="detail-key">Explore index</span>
                    {#if rootMeta}
                      <span class="detail-subtext" data-testid="hashtree-index-root-meta">{rootMeta}</span>
                    {/if}
                  </div>
                  <a
                    class="index-chip-button"
                    href={rootHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={rootHref}
                    data-testid="hashtree-index-explore-root"
                  >Open in Drive <span aria-hidden="true">↗</span></a>
                </div>
              {:else if rootMeta}
                <div class="detail-meta">
                  <span class="detail-key">Root status</span>
                  <span class="detail-subtext" data-testid="hashtree-index-root-meta">{rootMeta}</span>
                </div>
              {/if}

              {#if entry.stats && entry.stats.length > 0}
                <dl class="stats-grid" data-testid="hashtree-index-stats">
                  {#each entry.stats as stat (stat.label)}
                    <div class="stat-cell">
                      <dt>{stat.label}</dt>
                      <dd>{stat.value}</dd>
                    </div>
                  {/each}
                </dl>
              {/if}

              <div class="refs-section">
                <span class="detail-key">
                  {#if onChangeRefs}
                    {entry.multiRef ? 'Configured indexes' : 'Configured index'}
                  {:else}
                    {entry.refs.length > 1 ? 'Trees' : 'Tree'}
                  {/if}
                </span>
                <div class="refs-list">
                  {#each entry.refs as ref (ref)}
                    {@const refHref = hashtreeIndexExplorerUrl(ref, explorerBaseUrl)}
                    <div class="ref-row" data-testid="hashtree-index-ref" data-ref={ref}>
                      {#if refHref}
                        <a
                          class="detail-code ref-link"
                          href={refHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={refHref}
                          data-testid="hashtree-index-ref-link"
                        >
                          <span class="ref-link-text">{formatHashtreeIndexRefShort(ref)}</span>
                          <span class="ref-link-arrow" aria-hidden="true">↗</span>
                        </a>
                      {:else}
                        <code class="detail-code ref-code" title={ref}>{formatHashtreeIndexRefShort(ref)}</code>
                      {/if}
                      {#if onChangeRefs && entry.multiRef && entry.refs.length > 1}
                        <button
                          type="button"
                          class="index-remove-button"
                          aria-label={`Remove ${ref}`}
                          title={`Remove ${ref}`}
                          onclick={() => removeRef(entry, ref)}
                        >×</button>
                      {/if}
                    </div>
                  {/each}
                </div>
              </div>

              {#if onChangeRefs}
                <form
                  class="ref-form"
                  onsubmit={(event) => {
                    event.preventDefault();
                    submitRef(entry);
                  }}
                >
                  <input
                    type="text"
                    class="ref-input"
                    data-testid={`hashtree-index-input-${entry.id}`}
                    aria-label={entry.multiRef ? `Add ${entry.label} index URL` : `Set ${entry.label} index URL`}
                    placeholder={entry.multiRef ? 'Add npub1.../tree or nhash1...' : 'Replace with npub1.../tree or nhash1...'}
                    value={draftInputs[entry.id] ?? ''}
                    oninput={(event) => updateDraft(entry.id, event.currentTarget.value)}
                  />
                  <button
                    type="submit"
                    class="index-primary-button"
                    data-testid={`hashtree-index-submit-${entry.id}`}
                  >{entry.multiRef ? 'Add' : 'Save'}</button>
                </form>
                {#if inputErrors[entry.id]}
                  <p class="index-error" role="alert">{inputErrors[entry.id]}</p>
                {/if}
              {/if}

              {#if onRefreshEntry || (onResetEntry && customized)}
                <div class="entry-actions">
                  {#if onRefreshEntry}
                    <button
                      type="button"
                      class="index-chip-button"
                      data-testid={`hashtree-index-refresh-${entry.id}`}
                      disabled={refreshing}
                      onclick={() => void onRefreshEntry?.(entry.id)}
                    >{refreshing ? 'Refreshing…' : 'Refresh'}</button>
                  {/if}
                  {#if onResetEntry && customized}
                    <button
                      type="button"
                      class="index-chip-button"
                      data-testid={`hashtree-index-reset-${entry.id}`}
                      onclick={() => onResetEntry?.(entry.id)}
                    >Reset default</button>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        </div>
      </SettingsGroupItem>
    {/each}

    {#if showFooter}
      <SettingsGroupItem isLast={true}>
        <div class="group-footer">
          {#if onRefreshAll}
            <button
              type="button"
              class="index-chip-button"
              data-testid="hashtree-indexes-refresh-all"
              disabled={anyRefreshing}
              onclick={() => void onRefreshAll?.()}
            >{anyRefreshing ? 'Refreshing…' : 'Refresh all'}</button>
          {/if}
          {#if hasResetAction}
            <button
              type="button"
              class="index-chip-button"
              data-testid="hashtree-indexes-reset-all"
              onclick={handleResetFooter}
            >{indexers && !onChangeRefs ? 'Reset default' : 'Reset all defaults'}</button>
          {/if}
        </div>
      </SettingsGroupItem>
    {/if}
  </SettingsGroup>
</div>

<style>
  .indexers-section {
    display: grid;
    gap: 0.6rem;
    min-width: 0;
  }

  .indexers-header,
  .indexer-main {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  .indexer-main {
    flex: 1;
  }

  .index-item {
    display: grid;
    gap: 0.75rem;
    min-width: 0;
  }

  .index-summary-button {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .index-summary-button:focus-visible,
  .index-chip-button:focus-visible,
  .index-primary-button:focus-visible,
  .index-remove-button:focus-visible,
  .ref-link:focus-visible,
  .ref-input:focus-visible {
    outline: 2px solid var(--iris-settings-focus, rgb(139 92 246));
    outline-offset: 2px;
  }

  .index-summary-main {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
    flex: 1;
  }

  .index-title-row {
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

  .status-available {
    background: #10b981;
  }

  .status-cached,
  .status-resolving {
    background: #f59e0b;
  }

  .status-unavailable {
    background: #ef4444;
  }

  .index-label {
    font-size: 0.9rem;
    font-weight: 500;
  }

  .index-badge {
    flex: none;
    padding: 0.1rem 0.45rem;
    border-radius: 9999px;
    background: var(--iris-control, color-mix(in srgb, currentColor 12%, transparent));
    color: inherit;
    font-size: 0.7rem;
    font-weight: 600;
    line-height: 1.25;
  }

  .index-subtitle {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.78rem;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 65%, transparent));
  }

  .chevron {
    font-size: 1.25rem;
    line-height: 1;
    flex: none;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 65%, transparent));
    transition: transform 150ms ease;
  }

  .chevron.expanded {
    transform: rotate(90deg);
  }

  .index-details {
    display: grid;
    gap: 0.75rem;
    padding-top: 0.5rem;
    border-top: 1px solid var(--iris-settings-divider, color-mix(in srgb, currentColor 10%, transparent));
  }

  .index-description {
    margin: 0;
    font-size: 0.8rem;
    line-height: 1.4;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 65%, transparent));
  }

  .index-error {
    margin: 0;
    font-size: 0.8rem;
    color: #ef4444;
  }

  .detail-row,
  .ref-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-width: 0;
  }

  .detail-meta {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
    flex: 1;
  }

  .detail-key {
    display: block;
    font-size: 0.72rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.025em;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 60%, transparent));
  }

  .detail-subtext {
    font-size: 0.78rem;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 68%, transparent));
  }

  .detail-code {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.78rem;
  }

  .ref-code {
    min-width: 0;
    flex: 1;
  }

  .ref-link {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    max-width: 100%;
    border-radius: 0.35rem;
    color: inherit;
    text-decoration: none;
  }

  .ref-link:hover {
    text-decoration: underline;
  }

  .ref-link-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ref-link-arrow {
    flex: none;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 62%, transparent));
  }

  .stats-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
    gap: 0.5rem;
    margin: 0;
  }

  .stat-cell {
    padding: 0.5rem 0.65rem;
    border-radius: 0.5rem;
    background: var(--iris-surface-subtle, color-mix(in srgb, currentColor 5%, transparent));
  }

  .stat-cell dt {
    font-size: 0.7rem;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 62%, transparent));
  }

  .stat-cell dd {
    margin: 0.15rem 0 0;
    font-size: 0.85rem;
    font-weight: 600;
  }

  .refs-section {
    display: grid;
    gap: 0.35rem;
    min-width: 0;
  }

  .refs-list {
    display: grid;
    gap: 0.35rem;
    min-width: 0;
  }

  .entry-actions,
  .group-footer {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .ref-form {
    display: flex;
    gap: 0.5rem;
    min-width: 0;
  }

  .ref-input {
    min-width: 0;
    flex: 1;
    padding: 0.45rem 0.65rem;
    border: 0;
    border-radius: 0.5rem;
    background: var(--iris-control, color-mix(in srgb, currentColor 10%, transparent));
    color: inherit;
    font-size: 0.82rem;
  }

  .ref-input::placeholder {
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 45%, transparent));
  }

  .index-chip-button {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    flex: none;
    padding: 0.3rem 0.75rem;
    border: 0;
    border-radius: 9999px;
    background: var(--iris-control, color-mix(in srgb, currentColor 12%, transparent));
    color: inherit;
    font-size: 0.76rem;
    font-weight: 600;
    line-height: 1.25;
    text-decoration: none;
    cursor: pointer;
  }

  .index-chip-button:hover:not(:disabled) {
    background: var(--iris-settings-row-hover, color-mix(in srgb, currentColor 16%, transparent));
  }

  .index-chip-button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .index-primary-button {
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

  .index-remove-button {
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    flex: none;
    padding: 0;
    border: 0;
    border-radius: 9999px;
    background: transparent;
    color: var(--iris-settings-muted, color-mix(in srgb, currentColor 65%, transparent));
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
  }

  .index-remove-button:hover {
    background: var(--iris-settings-row-hover, color-mix(in srgb, currentColor 12%, transparent));
  }
</style>
