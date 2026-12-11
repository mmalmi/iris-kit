<script lang="ts">
  export type PollComposerType = 'singlechoice' | 'multiplechoice';

  export interface PollDurationOption {
    label: string;
    seconds: number | null;
  }

  const DEFAULT_DURATIONS: readonly PollDurationOption[] = [
    { label: '1 hour', seconds: 3_600 },
    { label: '6 hours', seconds: 21_600 },
    { label: '1 day', seconds: 86_400 },
    { label: '3 days', seconds: 259_200 },
    { label: '7 days', seconds: 604_800 },
    { label: 'No end date', seconds: null },
  ];

  interface Props {
    options?: string[];
    pollType?: PollComposerType;
    durationSeconds?: number | null;
    disabled?: boolean;
    maxOptions?: number;
    onRemovePoll?: () => void;
    class?: string;
  }

  let {
    options = $bindable<string[]>(['', '']),
    pollType = $bindable<PollComposerType>('singlechoice'),
    durationSeconds = $bindable<number | null>(86_400),
    disabled = false,
    maxOptions = 10,
    onRemovePoll = undefined,
    class: className = '',
  }: Props = $props();

  function updateOption(index: number, value: string): void {
    options = options.map((item, idx) => (idx === index ? value : item));
  }

  function addOption(): void {
    if (disabled || options.length >= maxOptions) {
      return;
    }
    options = [...options, ''];
  }

  function removeOption(index: number): void {
    if (disabled || options.length <= 2) {
      return;
    }
    options = options.filter((_, idx) => idx !== index);
  }

  function handleDurationChange(event: Event): void {
    const raw = (event.currentTarget as HTMLSelectElement).value;
    if (!raw) {
      durationSeconds = null;
      return;
    }
    const parsed = Number(raw);
    durationSeconds = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }

  function handlePollTypeChange(event: Event): void {
    const raw = (event.currentTarget as HTMLSelectElement).value;
    pollType = raw === 'multiplechoice' ? 'multiplechoice' : 'singlechoice';
  }
</script>

<div class={`iris-poll-composer ${className}`.trim()}>
  <div class="iris-poll-composer-header">
    <span class="iris-poll-composer-title">Poll options</span>
    {#if onRemovePoll}
      <button
        type="button"
        class="iris-poll-composer-remove-all"
        {disabled}
        onclick={onRemovePoll}
      >
        Remove poll
      </button>
    {/if}
  </div>

  <div class="iris-poll-composer-list">
    {#each options as option, index (index)}
      <div class="iris-poll-composer-row">
        <input
          type="text"
          class="iris-poll-composer-input"
          placeholder={`Option ${index + 1}`}
          maxlength={160}
          value={option}
          {disabled}
          aria-label={`Poll option ${index + 1}`}
          oninput={(event) => updateOption(index, (event.currentTarget as HTMLInputElement).value)}
        />
        {#if options.length > 2}
          <button
            type="button"
            class="iris-poll-composer-remove"
            aria-label={`Remove option ${index + 1}`}
            {disabled}
            onclick={() => removeOption(index)}
          >
            ×
          </button>
        {/if}
      </div>
    {/each}
  </div>

  <div class="iris-poll-composer-controls">
    {#if options.length < maxOptions}
      <button
        type="button"
        class="iris-poll-composer-add"
        {disabled}
        onclick={addOption}
      >
        + Add option
      </button>
    {/if}

    <div class="iris-poll-composer-selects">
      <select
        class="iris-poll-composer-select"
        aria-label="Poll choice type"
        value={pollType}
        {disabled}
        onchange={handlePollTypeChange}
      >
        <option value="singlechoice">Single choice</option>
        <option value="multiplechoice">Multiple choice</option>
      </select>

      <select
        class="iris-poll-composer-select"
        aria-label="Poll duration"
        value={durationSeconds === null ? '' : String(durationSeconds)}
        {disabled}
        onchange={handleDurationChange}
      >
        {#each DEFAULT_DURATIONS as preset}
          <option value={preset.seconds === null ? '' : String(preset.seconds)}>{preset.label}</option>
        {/each}
      </select>
    </div>
  </div>
</div>

<style>
  .iris-poll-composer {
    display: grid;
    gap: 0.5rem;
    padding: 0.65rem;
    border-radius: var(--iris-poll-radius, 0.7rem);
    border: 1px solid var(--iris-poll-border, color-mix(in srgb, currentColor 15%, transparent));
    background: var(--iris-poll-bg, color-mix(in srgb, currentColor 4%, transparent));
  }

  .iris-poll-composer-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .iris-poll-composer-title {
    font-size: 0.8rem;
    font-weight: 600;
    color: var(--iris-poll-muted, color-mix(in srgb, currentColor 70%, transparent));
  }

  .iris-poll-composer-remove-all {
    border: 0;
    padding: 0.15rem 0.3rem;
    border-radius: 0.35rem;
    background: transparent;
    color: var(--iris-poll-muted, color-mix(in srgb, currentColor 70%, transparent));
    font: inherit;
    font-size: 0.78rem;
    cursor: pointer;
  }

  .iris-poll-composer-remove-all:hover:not(:disabled) {
    color: #ef4444;
  }

  .iris-poll-composer-list {
    display: grid;
    gap: 0.4rem;
  }

  .iris-poll-composer-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .iris-poll-composer-input {
    flex: 1;
    min-width: 0;
    padding: 0.45rem 0.65rem;
    border-radius: 0.5rem;
    border: 1px solid var(--iris-poll-border, color-mix(in srgb, currentColor 18%, transparent));
    background: var(--iris-poll-input-bg, transparent);
    color: inherit;
    font: inherit;
    font-size: 0.9rem;
  }

  .iris-poll-composer-remove {
    flex: none;
    width: 1.85rem;
    height: 1.85rem;
    border-radius: 0.45rem;
    border: 1px solid var(--iris-poll-border, color-mix(in srgb, currentColor 16%, transparent));
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
  }

  .iris-poll-composer-controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .iris-poll-composer-add {
    border: 1px solid var(--iris-poll-border, color-mix(in srgb, currentColor 18%, transparent));
    border-radius: 0.5rem;
    padding: 0.3rem 0.6rem;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.8rem;
    font-weight: 500;
    cursor: pointer;
  }

  .iris-poll-composer-selects {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    margin-left: auto;
  }

  .iris-poll-composer-select {
    padding: 0.3rem 0.5rem;
    border-radius: 0.5rem;
    border: 1px solid var(--iris-poll-border, color-mix(in srgb, currentColor 18%, transparent));
    background: var(--iris-poll-input-bg, transparent);
    color: inherit;
    font: inherit;
    font-size: 0.8rem;
  }

  .iris-poll-composer-input:focus-visible,
  .iris-poll-composer-select:focus-visible,
  .iris-poll-composer-add:focus-visible,
  .iris-poll-composer-remove:focus-visible,
  .iris-poll-composer-remove-all:focus-visible {
    outline: 2px solid var(--iris-poll-accent, #6366f1);
    outline-offset: 2px;
  }

  button:disabled,
  input:disabled,
  select:disabled {
    opacity: 0.55;
    cursor: default;
  }
</style>
