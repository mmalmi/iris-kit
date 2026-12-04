export const DEFAULT_COPY_RESET_MS = 2000;

export type CopyResult = 'copied' | 'prompted' | 'failed';
export type CopyResetTimer = ReturnType<typeof setTimeout> | null;

export interface CopyToClipboardOptions {
  legacyCommand?: boolean;
  promptLabel?: string;
}

export async function copyToClipboard(
  text: string | null | undefined,
  options: CopyToClipboardOptions = {},
): Promise<CopyResult> {
  const copyText = text ?? '';
  if (!copyText) return 'failed';

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(copyText);
      return 'copied';
    }
  } catch {
    // Fall through to the prompt fallback when a caller opts into it.
  }

  if (options.legacyCommand && typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    const textarea = document.createElement('textarea');
    textarea.value = copyText;
    textarea.readOnly = true;
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    try {
      textarea.select();
      if (document.execCommand('copy')) return 'copied';
    } catch {
      // Fall through if execCommand fails in this browser.
    } finally {
      textarea.value = '';
      textarea.remove();
    }
  }

  if (options.promptLabel && typeof window !== 'undefined' && typeof window.prompt === 'function') {
    window.prompt(options.promptLabel, copyText);
    return 'prompted';
  }

  return 'failed';
}

export function scheduleCopyReset(
  timer: CopyResetTimer,
  reset: () => void,
  resetMs = DEFAULT_COPY_RESET_MS,
): ReturnType<typeof setTimeout> {
  clearCopyReset(timer);
  return setTimeout(reset, resetMs);
}

export function clearCopyReset(timer: CopyResetTimer): void {
  if (timer) {
    clearTimeout(timer);
  }
}

export function truncateMiddle(text: string, maxLength: number | null | undefined): string {
  if (maxLength == null || !Number.isFinite(maxLength)) return text;
  if (maxLength <= 0) return '';
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return text.slice(0, maxLength);
  const available = maxLength - 3;
  const start = Math.ceil(available / 2);
  const end = Math.floor(available / 2);
  return end > 0 ? `${text.slice(0, start)}...${text.slice(-end)}` : `${text.slice(0, start)}...`;
}
