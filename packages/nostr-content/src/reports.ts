import { isHex64 } from './bech32.js';

export const REPORT_EVENT_KIND = 1984;
export const MAX_REPORT_DETAILS_LENGTH = 2_000;

export const REPORT_REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'impersonation', label: 'Impersonation' },
  { value: 'nudity', label: 'Nudity' },
  { value: 'malware', label: 'Malware' },
  { value: 'profanity', label: 'Abusive language' },
  { value: 'illegal', label: 'Illegal content' },
  { value: 'other', label: 'Other' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

export interface ReportTarget {
  id: string;
  pubkey: string;
}

export interface ReportEventTemplate {
  kind: typeof REPORT_EVENT_KIND;
  created_at: number;
  content: string;
  tags: string[][];
}

/**
 * Build a NIP-56 report event template (`kind: 1984`) targeting a specific event
 * and its author.
 */
export function createReportDraft(
  target: ReportTarget,
  reason: ReportReason,
  details = '',
  nowSec = Math.floor(Date.now() / 1_000),
): ReportEventTemplate {
  const id = target.id.trim().toLowerCase();
  const pubkey = target.pubkey.trim().toLowerCase();
  if (!isHex64(id) || !isHex64(pubkey)) {
    throw new Error('Invalid post.');
  }
  if (!REPORT_REASONS.some((item) => item.value === reason)) {
    throw new Error('Choose a reason.');
  }
  if (details.length > MAX_REPORT_DETAILS_LENGTH) {
    throw new Error('Keep the details under 2,000 characters.');
  }
  return {
    kind: REPORT_EVENT_KIND,
    created_at: nowSec,
    content: details.trim(),
    tags: [
      ['e', id, reason],
      ['p', pubkey],
    ],
  };
}
