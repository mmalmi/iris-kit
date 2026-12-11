<script lang="ts">
  export interface PollCardOptionInput {
    id: string;
    label: string;
  }

  export interface PollCardPollInput {
    id: string;
    pollType: 'singlechoice' | 'multiplechoice';
    endsAt: number | null;
    options: readonly PollCardOptionInput[];
  }

  export interface PollCardOptionTally {
    id: string;
    label: string;
    count: number;
    percentage: number;
    selectedByViewer?: boolean;
  }

  export interface PollCardTallyInput {
    totalVoters: number;
    totalVotes?: number;
    closed: boolean;
    options: readonly PollCardOptionTally[];
    viewerOptionIds?: readonly string[];
    viewerVoted?: boolean;
    winningOptionIds?: readonly string[];
  }

  interface Props {
    poll: PollCardPollInput;
    tally: PollCardTallyInput;
    canVote?: boolean;
    voting?: boolean;
    error?: string;
    compact?: boolean;
    showResults?: boolean;
    timeLabel?: string;
    stopPropagation?: boolean;
    onVote?: (optionIds: string[]) => void | Promise<void>;
    class?: string;
  }

  let {
    poll,
    tally,
    canVote = false,
    voting = false,
    error = '',
    compact = false,
    showResults = undefined,
    timeLabel = undefined,
    stopPropagation = true,
    onVote = undefined,
    class: className = '',
  }: Props = $props();

  let draftSelection = $state<string[]>([]);
  let peekingResults = $state(false);
  let changingVote = $state(false);
  let lastPollId = $state('');

  $effect(() => {
    if (poll.id !== lastPollId) {
      lastPollId = poll.id;
      draftSelection = [];
      peekingResults = false;
      changingVote = false;
    }
  });

  function formatRemaining(endsAt: number | null): string {
    if (endsAt === null || !Number.isFinite(endsAt)) {
      return '';
    }
    const remaining = Math.floor(endsAt - Date.now() / 1_000);
    if (remaining <= 0) {
      return 'Ended';
    }
    if (remaining < 60) {
      return '< 1m left';
    }
    if (remaining < 3_600) {
      return `${Math.floor(remaining / 60)}m left`;
    }
    if (remaining < 86_400) {
      return `${Math.floor(remaining / 3_600)}h left`;
    }
    return `${Math.floor(remaining / 86_400)}d left`;
  }

  let viewerChoiceSet = $derived(new Set(tally.viewerOptionIds ?? []));
  let viewerVoted = $derived(Boolean(tally.viewerVoted ?? viewerChoiceSet.size > 0));
  let winningSet = $derived(new Set(tally.winningOptionIds ?? []));
  let interactive = $derived(Boolean(canVote && onVote && !tally.closed));
  let inVoteMode = $derived(
    showResults === true
      ? false
      : interactive && (changingVote || (!viewerVoted && !peekingResults)),
  );
  let resolvedTimeLabel = $derived(timeLabel ?? (tally.closed ? 'Ended' : formatRemaining(poll.endsAt)));
  let voteCountText = $derived(
    tally.totalVoters === 0
      ? 'No votes yet'
      : tally.totalVoters === 1
        ? '1 vote'
        : `${tally.totalVoters.toLocaleString()} votes`,
  );
  let tallyByOptionId = $derived(
    new Map(tally.options.map((option) => [option.id, option])),
  );

  function stopIfNeeded(event: Event): void {
    if (stopPropagation) {
      event.stopPropagation();
    }
  }

  async function submitVote(optionIds: string[]): Promise<void> {
    if (!onVote || voting || optionIds.length === 0) {
      return;
    }
    await onVote(optionIds);
    changingVote = false;
    peekingResults = false;
  }

  function handleOptionClick(event: MouseEvent, optionId: string): void {
    stopIfNeeded(event);
    if (!inVoteMode || voting) {
      return;
    }
    if (poll.pollType === 'singlechoice') {
      void submitVote([optionId]);
      return;
    }
    if (draftSelection.includes(optionId)) {
      draftSelection = draftSelection.filter((id) => id !== optionId);
    } else {
      draftSelection = [...draftSelection, optionId];
    }
  }

  function handleSubmitMulti(event: MouseEvent): void {
    stopIfNeeded(event);
    if (draftSelection.length > 0) {
      void submitVote([...draftSelection]);
    }
  }

  function startChangeVote(event: MouseEvent): void {
    stopIfNeeded(event);
    draftSelection = [...viewerChoiceSet];
    peekingResults = false;
    changingVote = true;
  }

  function togglePeekResults(event: MouseEvent): void {
    stopIfNeeded(event);
    if (changingVote) {
      changingVote = false;
      peekingResults = false;
    } else {
      peekingResults = !peekingResults;
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class={`iris-poll-card ${compact ? 'is-compact' : ''} ${className}`.trim()}
  role="group"
  aria-label={poll.pollType === 'multiplechoice' ? 'Multiple-choice poll' : 'Poll'}
  data-poll-id={poll.id}
  data-poll-mode={inVoteMode ? 'vote' : 'results'}
  onclick={stopIfNeeded}
  onkeydown={stopIfNeeded}
>
  <div class="iris-poll-options">
    {#each poll.options as option (option.id)}
      {@const optionTally = tallyByOptionId.get(option.id)}
      {@const percentage = optionTally?.percentage ?? 0}
      {@const selected = optionTally?.selectedByViewer ?? viewerChoiceSet.has(option.id)}
      {@const draftSelected = draftSelection.includes(option.id)}
      {@const isWinner = tally.closed && winningSet.has(option.id)}
      {#if inVoteMode}
        <button
          type="button"
          class="iris-poll-option is-interactive"
          class:is-selected={draftSelected || (changingVote && selected && draftSelection.length === 0)}
          aria-pressed={poll.pollType === 'multiplechoice' ? draftSelected : selected}
          disabled={voting}
          data-poll-option-id={option.id}
          onclick={(event) => handleOptionClick(event, option.id)}
        >
          <span class="iris-poll-indicator" class:is-multi={poll.pollType === 'multiplechoice'} class:is-checked={draftSelected} aria-hidden="true">
            {#if draftSelected}
              <svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true">
                <path d="M6.4 11.4 3.2 8.2l1.1-1.1 2.1 2.1 5.3-5.3 1.1 1.1-6.4 6.4Z" />
              </svg>
            {/if}
          </span>
          <span class="iris-poll-label">{option.label}</span>
        </button>
      {:else}
        <div
          class="iris-poll-option is-result"
          class:is-selected={selected}
          class:is-winner={isWinner}
          data-poll-option-id={option.id}
        >
          <div
            class="iris-poll-bar"
            class:is-selected={selected}
            class:is-winner={isWinner}
            style={`width: ${Math.max(0, Math.min(100, percentage))}%`}
            aria-hidden="true"
          ></div>
          <span class="iris-poll-label-wrap">
            <span class="iris-poll-label">{option.label}</span>
            {#if selected}
              <span class="iris-poll-check" aria-label="Your vote" title="Your vote">
                <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
                  <path d="M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Zm2.88 4.62-3.5 3.75a.75.75 0 0 1-1.08.02L4.88 8.47a.75.75 0 1 1 1.06-1.06l.87.87 2.97-3.18a.75.75 0 0 1 1.1 1.02Z" />
                </svg>
              </span>
            {/if}
          </span>
          <span class="iris-poll-pct">{percentage}%</span>
        </div>
      {/if}
    {/each}
  </div>

  <div class="iris-poll-footer">
    <div class="iris-poll-meta">
      <span>{voteCountText}</span>
      {#if poll.pollType === 'multiplechoice'}
        <span aria-hidden="true">·</span>
        <span>Multiple choice</span>
      {/if}
      {#if resolvedTimeLabel}
        <span aria-hidden="true">·</span>
        <span>{resolvedTimeLabel}</span>
      {/if}
    </div>

    <div class="iris-poll-actions">
      {#if inVoteMode && poll.pollType === 'multiplechoice'}
        <button
          type="button"
          class="iris-poll-submit"
          disabled={voting || draftSelection.length === 0}
          onclick={handleSubmitMulti}
        >
          {voting ? 'Voting…' : 'Vote'}
        </button>
      {/if}

      {#if interactive && showResults !== true}
        {#if inVoteMode}
          <button
            type="button"
            class="iris-poll-link"
            disabled={voting}
            onclick={togglePeekResults}
          >
            {changingVote ? 'Cancel' : 'Results'}
          </button>
        {:else if viewerVoted}
          <button
            type="button"
            class="iris-poll-link"
            disabled={voting}
            onclick={startChangeVote}
          >
            Change vote
          </button>
        {:else if peekingResults}
          <button
            type="button"
            class="iris-poll-link"
            disabled={voting}
            onclick={togglePeekResults}
          >
            Vote
          </button>
        {/if}
      {/if}
    </div>
  </div>

  {#if error}
    <p class="iris-poll-error" role="alert">{error}</p>
  {/if}
</div>

<style>
  .iris-poll-card {
    display: grid;
    gap: 0.5rem;
    margin-top: 0.5rem;
    min-width: 0;
  }

  .iris-poll-options {
    display: grid;
    gap: 0.4rem;
    min-width: 0;
  }

  .iris-poll-option {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.55rem;
    width: 100%;
    min-height: 2.5rem;
    padding: 0.45rem 0.75rem;
    border-radius: var(--iris-poll-radius, 0.6rem);
    border: 1px solid var(--iris-poll-border, color-mix(in srgb, currentColor 16%, transparent));
    background: var(--iris-poll-bg, color-mix(in srgb, currentColor 4%, transparent));
    color: var(--iris-poll-text, inherit);
    font: inherit;
    font-size: 0.92rem;
    line-height: 1.3;
    text-align: left;
    overflow: hidden;
    box-sizing: border-box;
  }

  .is-compact .iris-poll-option {
    min-height: 2.1rem;
    padding: 0.32rem 0.6rem;
    font-size: 0.84rem;
  }

  .iris-poll-option.is-interactive {
    cursor: pointer;
    transition: background-color 120ms ease, border-color 120ms ease;
  }

  .iris-poll-option.is-interactive:hover:not(:disabled) {
    background: var(--iris-poll-hover-bg, color-mix(in srgb, currentColor 8%, transparent));
    border-color: var(--iris-poll-hover-border, color-mix(in srgb, currentColor 30%, transparent));
  }

  .iris-poll-option.is-interactive:focus-visible,
  .iris-poll-submit:focus-visible,
  .iris-poll-link:focus-visible {
    outline: 2px solid var(--iris-poll-accent, #6366f1);
    outline-offset: 2px;
  }

  .iris-poll-option.is-interactive:disabled {
    opacity: 0.65;
    cursor: wait;
  }

  .iris-poll-option.is-selected {
    border-color: var(--iris-poll-selected-border, color-mix(in srgb, var(--iris-poll-accent, #6366f1) 60%, transparent));
  }

  .iris-poll-indicator {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1rem;
    height: 1rem;
    border-radius: 999px;
    border: 1.5px solid var(--iris-poll-muted, color-mix(in srgb, currentColor 45%, transparent));
    color: #fff;
    box-sizing: border-box;
  }

  .iris-poll-indicator.is-multi {
    border-radius: 0.25rem;
  }

  .iris-poll-indicator.is-checked {
    border-color: var(--iris-poll-accent, #6366f1);
    background: var(--iris-poll-accent, #6366f1);
  }

  .iris-poll-bar {
    position: absolute;
    inset: 0 auto 0 0;
    background: var(--iris-poll-bar-bg, color-mix(in srgb, currentColor 10%, transparent));
    transition: width 180ms ease;
    pointer-events: none;
  }

  .iris-poll-bar.is-selected,
  .iris-poll-bar.is-winner {
    background: var(--iris-poll-bar-selected-bg, color-mix(in srgb, var(--iris-poll-accent, #6366f1) 24%, transparent));
  }

  .iris-poll-label-wrap {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-width: 0;
    flex: 1;
  }

  .iris-poll-label {
    position: relative;
    z-index: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .iris-poll-option.is-winner .iris-poll-label,
  .iris-poll-option.is-selected .iris-poll-label {
    font-weight: 600;
  }

  .iris-poll-check {
    flex: none;
    display: inline-flex;
    align-items: center;
    color: var(--iris-poll-accent, #6366f1);
  }

  .iris-poll-pct {
    position: relative;
    z-index: 1;
    flex: none;
    margin-left: auto;
    font-size: 0.85em;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--iris-poll-muted, color-mix(in srgb, currentColor 72%, transparent));
  }

  .iris-poll-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.5rem;
    min-height: 1.5rem;
    font-size: 0.8rem;
    color: var(--iris-poll-muted, color-mix(in srgb, currentColor 65%, transparent));
  }

  .iris-poll-meta {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.35rem;
  }

  .iris-poll-actions {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }

  .iris-poll-submit {
    border: 0;
    border-radius: 999px;
    padding: 0.25rem 0.75rem;
    font: inherit;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    color: var(--iris-poll-submit-text, #fff);
    background: var(--iris-poll-accent, #6366f1);
  }

  .iris-poll-submit:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .iris-poll-link {
    border: 0;
    padding: 0.1rem 0.2rem;
    border-radius: 0.35rem;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
    text-decoration: none;
  }

  .iris-poll-link:hover:not(:disabled) {
    text-decoration: underline;
  }

  .iris-poll-link:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .iris-poll-error {
    margin: 0;
    font-size: 0.8rem;
    color: #ef4444;
  }
</style>
