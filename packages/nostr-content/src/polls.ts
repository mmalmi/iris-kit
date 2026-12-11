import { isHex64 } from './bech32.js';

export const POLL_KIND = 1068;
export const POLL_RESPONSE_KIND = 1018;
export const POLL_TYPES = ['singlechoice', 'multiplechoice'] as const;
export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 10;
export const MAX_POLL_QUESTION_LENGTH = 1_000;
export const MAX_POLL_OPTION_LABEL_LENGTH = 160;
export const MAX_PARSED_POLL_OPTIONS = 64;

export type PollType = (typeof POLL_TYPES)[number];

export interface PollEventLike {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: readonly (readonly string[])[];
  content: string;
}

export interface PollOption {
  id: string;
  label: string;
}

export interface ParsedPoll {
  id: string;
  pubkey: string;
  createdAt: number;
  question: string;
  options: PollOption[];
  pollType: PollType;
  endsAt: number | null;
  relays: string[];
}

export interface ParsedPollResponse {
  id: string;
  pubkey: string;
  createdAt: number;
  pollId: string;
  optionIds: string[];
}

export interface PollOptionTally {
  id: string;
  label: string;
  count: number;
  percentage: number;
  voters: string[];
  selectedByViewer: boolean;
}

export interface PollTally {
  pollId: string;
  pollType: PollType;
  totalVoters: number;
  totalVotes: number;
  closed: boolean;
  endsAt: number | null;
  options: PollOptionTally[];
  viewerOptionIds: string[];
  viewerVoted: boolean;
  winningOptionIds: string[];
  filteredOutCount: number;
}

export interface PollTallyOptions {
  nowSec?: number;
  viewerPubkey?: string | null;
  /**
   * Voter admission predicate (e.g. social graph + non-overmuted filter).
   * When omitted, all valid responses within the poll time window are counted.
   */
  isAllowedVoter?: (pubkey: string) => boolean;
  /** Keep the viewer's own vote visible immediately even while graph badges warm. */
  allowViewerVote?: boolean;
}

export interface PollDraftInput {
  question: string;
  options: readonly (string | PollOption)[];
  pollType?: PollType;
  endsAt?: number | null;
  relays?: readonly string[];
  extraTags?: readonly (readonly string[])[];
  createdAt?: number;
}

export interface PollResponseDraftOptions {
  nowSec?: number;
  allowAfterEnd?: boolean;
  extraTags?: readonly (readonly string[])[];
  createdAt?: number;
}

export interface PollEventTemplate {
  kind: number;
  content: string;
  tags: string[][];
  created_at: number;
}

const OPTION_ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function randomOptionId(index: number): string {
  const bytes = new Uint8Array(8);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    let out = '';
    for (const byte of bytes) {
      out += OPTION_ID_ALPHABET[byte % OPTION_ID_ALPHABET.length]!;
    }
    return out;
  }
  return `opt${index + 1}_${Math.floor(Math.random() * 1e9).toString(36)}`;
}

export function isPollEvent(event: Pick<PollEventLike, 'kind'> | null | undefined): boolean {
  return event?.kind === POLL_KIND;
}

export function isPollResponseEvent(event: Pick<PollEventLike, 'kind'> | null | undefined): boolean {
  return event?.kind === POLL_RESPONSE_KIND;
}

export function normalizePollRelayUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    if ((url.protocol !== 'wss:' && url.protocol !== 'ws:') || url.username || url.password || url.hash) {
      return null;
    }
    const normalizedPath = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host.toLowerCase()}${normalizedPath}${url.search}`;
  } catch {
    return null;
  }
}

export function isPollClosed(
  poll: Pick<ParsedPoll, 'endsAt'>,
  nowSec = Math.floor(Date.now() / 1_000),
): boolean {
  return poll.endsAt !== null && Number.isFinite(nowSec) && nowSec >= poll.endsAt;
}

export function formatPollTimeRemaining(
  endsAt: number | null,
  nowSec = Math.floor(Date.now() / 1_000),
): string {
  if (endsAt === null || !Number.isFinite(endsAt)) {
    return '';
  }
  const remaining = Math.floor(endsAt - nowSec);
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

export function parsePollEvent(event: PollEventLike | null | undefined): ParsedPoll | null {
  if (!event || event.kind !== POLL_KIND) {
    return null;
  }
  if (
    typeof event.id !== 'string'
    || typeof event.pubkey !== 'string'
    || !isHex64(event.id)
    || !isHex64(event.pubkey)
    || !Number.isSafeInteger(event.created_at)
    || event.created_at < 0
    || !Array.isArray(event.tags)
    || typeof event.content !== 'string'
  ) {
    return null;
  }

  const options: PollOption[] = [];
  const seenOptionIds = new Set<string>();
  const relays: string[] = [];
  const seenRelays = new Set<string>();
  let pollType: PollType = 'singlechoice';
  let endsAt: number | null = null;

  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag.length < 2) {
      continue;
    }
    const name = tag[0];
    if (name === 'option' && tag.length >= 3) {
      if (options.length >= MAX_PARSED_POLL_OPTIONS) {
        continue;
      }
      const optionId = typeof tag[1] === 'string' ? tag[1].trim() : '';
      const label = typeof tag[2] === 'string' ? tag[2].trim() : '';
      if (!optionId || !label || seenOptionIds.has(optionId)) {
        continue;
      }
      seenOptionIds.add(optionId);
      options.push({ id: optionId, label });
    } else if (name === 'polltype' && typeof tag[1] === 'string') {
      const normalizedType = tag[1].trim().toLowerCase();
      pollType = normalizedType === 'multiplechoice' ? 'multiplechoice' : 'singlechoice';
    } else if (name === 'endsAt' && endsAt === null && typeof tag[1] === 'string') {
      const raw = tag[1].trim();
      if (/^\d+$/.test(raw)) {
        const parsed = Number(raw);
        if (Number.isSafeInteger(parsed) && parsed > 0) {
          endsAt = parsed;
        }
      }
    } else if (name === 'relay' && typeof tag[1] === 'string') {
      const normalizedRelay = normalizePollRelayUrl(tag[1]);
      if (normalizedRelay && !seenRelays.has(normalizedRelay)) {
        seenRelays.add(normalizedRelay);
        relays.push(normalizedRelay);
      }
    }
  }

  if (options.length < MIN_POLL_OPTIONS) {
    return null;
  }

  return {
    id: event.id.toLowerCase(),
    pubkey: event.pubkey.toLowerCase(),
    createdAt: event.created_at,
    question: event.content.trim(),
    options,
    pollType,
    endsAt,
    relays,
  };
}

export function parsePollResponseEvent(
  event: PollEventLike | null | undefined,
): ParsedPollResponse | null {
  if (!event || event.kind !== POLL_RESPONSE_KIND) {
    return null;
  }
  if (
    typeof event.id !== 'string'
    || typeof event.pubkey !== 'string'
    || !isHex64(event.id)
    || !isHex64(event.pubkey)
    || !Number.isSafeInteger(event.created_at)
    || event.created_at < 0
    || !Array.isArray(event.tags)
  ) {
    return null;
  }

  let pollId: string | null = null;
  const optionIds: string[] = [];

  for (const tag of event.tags) {
    if (!Array.isArray(tag) || tag.length < 2) {
      continue;
    }
    if (tag[0] === 'e' && pollId === null && typeof tag[1] === 'string' && isHex64(tag[1])) {
      pollId = tag[1].toLowerCase();
    } else if (tag[0] === 'response' && typeof tag[1] === 'string') {
      const optionId = tag[1].trim();
      if (optionId) {
        optionIds.push(optionId);
      }
    }
  }

  if (!pollId || optionIds.length === 0) {
    return null;
  }

  return {
    id: event.id.toLowerCase(),
    pubkey: event.pubkey.toLowerCase(),
    createdAt: event.created_at,
    pollId,
    optionIds,
  };
}

function isParsedPollResponse(
  value: PollEventLike | ParsedPollResponse,
): value is ParsedPollResponse {
  return 'pollId' in value && 'optionIds' in value;
}

function extractValidChoices(
  pollType: PollType,
  rawOptionIds: readonly string[],
  validOptionIds: ReadonlySet<string>,
): string[] {
  if (pollType === 'singlechoice') {
    const first = rawOptionIds[0];
    return first && validOptionIds.has(first) ? [first] : [];
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const optionId of rawOptionIds) {
    if (!validOptionIds.has(optionId) || seen.has(optionId)) {
      continue;
    }
    seen.add(optionId);
    unique.push(optionId);
  }
  return unique;
}

export function tallyPollResponses(
  poll: ParsedPoll,
  responses: readonly (PollEventLike | ParsedPollResponse)[],
  options: PollTallyOptions = {},
): PollTally {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1_000);
  const viewerPubkey = options.viewerPubkey?.trim().toLowerCase() || null;
  const allowViewerVote = options.allowViewerVote ?? true;
  const isAllowedVoter = options.isAllowedVoter;
  const validOptionIds = new Set(poll.options.map((option) => option.id));
  const latestByVoter = new Map<string, { id: string; createdAt: number; choices: string[] }>();
  const filteredPubkeys = new Set<string>();

  for (const item of responses) {
    const parsed = isParsedPollResponse(item) ? item : parsePollResponseEvent(item);
    if (!parsed || parsed.pollId !== poll.id) {
      continue;
    }
    if (!Number.isSafeInteger(parsed.createdAt) || parsed.createdAt < 0) {
      continue;
    }
    if (poll.endsAt !== null && parsed.createdAt > poll.endsAt) {
      continue;
    }
    const choices = extractValidChoices(poll.pollType, parsed.optionIds, validOptionIds);
    if (choices.length === 0) {
      continue;
    }
    if (isAllowedVoter) {
      const isViewer = allowViewerVote && viewerPubkey !== null && parsed.pubkey === viewerPubkey;
      if (!isViewer && !isAllowedVoter(parsed.pubkey)) {
        filteredPubkeys.add(parsed.pubkey);
        continue;
      }
    }
    const previous = latestByVoter.get(parsed.pubkey);
    if (
      !previous
      || parsed.createdAt > previous.createdAt
      || (parsed.createdAt === previous.createdAt && parsed.id.localeCompare(previous.id) > 0)
    ) {
      latestByVoter.set(parsed.pubkey, {
        id: parsed.id,
        createdAt: parsed.createdAt,
        choices,
      });
    }
  }

  const votersByOption = new Map<string, string[]>();
  for (const option of poll.options) {
    votersByOption.set(option.id, []);
  }

  let totalVotes = 0;
  for (const [pubkey, entry] of latestByVoter) {
    for (const optionId of entry.choices) {
      votersByOption.get(optionId)?.push(pubkey);
      totalVotes += 1;
    }
  }

  const totalVoters = latestByVoter.size;
  const viewerEntry = viewerPubkey ? latestByVoter.get(viewerPubkey) : undefined;
  const viewerOptionIds = viewerEntry ? [...viewerEntry.choices] : [];
  const viewerChoiceSet = new Set(viewerOptionIds);

  let maxCount = 0;
  const optionTallies: PollOptionTally[] = poll.options.map((option) => {
    const voters = votersByOption.get(option.id) ?? [];
    const count = voters.length;
    if (count > maxCount) {
      maxCount = count;
    }
    const percentage = totalVoters > 0 ? Math.round((count / totalVoters) * 100) : 0;
    return {
      id: option.id,
      label: option.label,
      count,
      percentage,
      voters,
      selectedByViewer: viewerChoiceSet.has(option.id),
    };
  });

  const winningOptionIds = maxCount > 0
    ? optionTallies.filter((option) => option.count === maxCount).map((option) => option.id)
    : [];

  return {
    pollId: poll.id,
    pollType: poll.pollType,
    totalVoters,
    totalVotes,
    closed: isPollClosed(poll, nowSec),
    endsAt: poll.endsAt,
    options: optionTallies,
    viewerOptionIds,
    viewerVoted: viewerOptionIds.length > 0,
    winningOptionIds,
    filteredOutCount: filteredPubkeys.size,
  };
}

export function buildPollEventDraft(input: PollDraftInput): PollEventTemplate {
  const question = input.question.trim();
  if (!question) {
    throw new Error('Enter a poll question.');
  }
  if (question.length > MAX_POLL_QUESTION_LENGTH) {
    throw new Error(`Keep the poll question under ${MAX_POLL_QUESTION_LENGTH} characters.`);
  }

  const createdAt = input.createdAt ?? Math.floor(Date.now() / 1_000);
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
    throw new Error('Invalid poll creation timestamp.');
  }

  const pollType: PollType = input.pollType === 'multiplechoice' ? 'multiplechoice' : 'singlechoice';

  const normalizedOptions: PollOption[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < input.options.length; i += 1) {
    const raw = input.options[i]!;
    const label = (typeof raw === 'string' ? raw : raw.label).trim();
    if (!label) {
      continue;
    }
    if (label.length > MAX_POLL_OPTION_LABEL_LENGTH) {
      throw new Error(`Keep each poll option under ${MAX_POLL_OPTION_LABEL_LENGTH} characters.`);
    }
    let id = typeof raw === 'string' ? '' : raw.id.trim();
    if (!id || seenIds.has(id)) {
      do {
        id = randomOptionId(normalizedOptions.length);
      } while (seenIds.has(id));
    }
    seenIds.add(id);
    normalizedOptions.push({ id, label });
  }

  if (normalizedOptions.length < MIN_POLL_OPTIONS) {
    throw new Error(`Add at least ${MIN_POLL_OPTIONS} poll options.`);
  }
  if (normalizedOptions.length > MAX_POLL_OPTIONS) {
    throw new Error(`Use at most ${MAX_POLL_OPTIONS} poll options.`);
  }

  const tags: string[][] = normalizedOptions.map((option) => ['option', option.id, option.label]);
  tags.push(['polltype', pollType]);

  if (input.endsAt !== undefined && input.endsAt !== null) {
    if (!Number.isSafeInteger(input.endsAt) || input.endsAt <= createdAt) {
      throw new Error('Poll end time must be in the future.');
    }
    tags.push(['endsAt', String(input.endsAt)]);
  }

  if (input.relays) {
    const seenRelays = new Set<string>();
    for (const relay of input.relays) {
      const normalized = normalizePollRelayUrl(relay);
      if (normalized && !seenRelays.has(normalized)) {
        seenRelays.add(normalized);
        tags.push(['relay', normalized]);
      }
    }
  }

  if (input.extraTags) {
    for (const tag of input.extraTags) {
      if (tag.length > 0) {
        tags.push([...tag]);
      }
    }
  }

  return {
    kind: POLL_KIND,
    content: question,
    tags,
    created_at: createdAt,
  };
}

export function buildPollResponseEventDraft(
  poll: Pick<ParsedPoll, 'id' | 'pollType' | 'endsAt' | 'options'>,
  optionIds: readonly string[],
  options: PollResponseDraftOptions = {},
): PollEventTemplate {
  const pollId = poll.id.trim().toLowerCase();
  if (!isHex64(pollId)) {
    throw new Error('Invalid poll.');
  }

  const createdAt = options.createdAt ?? Math.floor(Date.now() / 1_000);
  const nowSec = options.nowSec ?? createdAt;
  if (!options.allowAfterEnd && isPollClosed(poll, nowSec)) {
    throw new Error('This poll has ended.');
  }

  const validOptionIds = new Set(poll.options.map((option) => option.id));
  const chosen: string[] = [];
  const seen = new Set<string>();
  for (const rawId of optionIds) {
    const id = rawId.trim();
    if (!id || !validOptionIds.has(id) || seen.has(id)) {
      continue;
    }
    seen.add(id);
    chosen.push(id);
  }

  if (chosen.length === 0) {
    throw new Error('Choose at least one poll option.');
  }
  if (poll.pollType === 'singlechoice' && chosen.length > 1) {
    throw new Error('This poll only allows a single choice.');
  }

  const tags: string[][] = [
    ['e', pollId],
    ...chosen.map((id) => ['response', id]),
  ];
  if (options.extraTags) {
    for (const tag of options.extraTags) {
      if (tag.length > 0) {
        tags.push([...tag]);
      }
    }
  }

  return {
    kind: POLL_RESPONSE_KIND,
    content: '',
    tags,
    created_at: createdAt,
  };
}
