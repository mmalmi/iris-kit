import type { Event, EventTemplate } from 'nostr-tools/pure';
import type { Filter } from 'nostr-tools/filter';

export type { Event, EventTemplate } from 'nostr-tools/pure';
export type { Filter } from 'nostr-tools/filter';

export interface EventSigner {
  getPublicKey(): string | Promise<string>;
  signEvent(event: EventTemplate): Event | Promise<Event>;
}

export interface HistorySourceStatus {
  id: string;
  complete: boolean;
  error?: string;
}

export interface HistoryStatus {
  complete: boolean;
  reason: string;
  sources?: readonly HistorySourceStatus[];
}

export interface FetchEventOptions {
  timeoutMs?: number;
  allowIncomplete?: boolean;
}

export interface FetchEventsOptions extends FetchEventOptions {
  maxEvents?: number;
}

/** The worker or native adapter owns networking, storage and publication retries. */
export interface AppEventBackend {
  subscribe(filters: Filter[], event: (event: Event) => void, history: (status?: HistoryStatus) => void): string;
  unsubscribe(id: string): void;
  publish(event: Event): Promise<unknown>;
}

type EventHandlers = {
  event: (event: Event) => void;
  history: (status: HistoryStatus) => void;
  close: () => void;
};

const DEFAULT_MAX_COLLECTED_EVENTS = 50_000;
const DEFAULT_FETCH_TIMEOUT_MS = 10_000;

function isRelaySourceId(id: string): boolean {
  return /^wss?:\/\//i.test(id);
}

/**
 * True when history finished cleanly across all participating sources, including
 * non-relay best-effort sources (such as FIPS P2P pubsub) that report
 * `complete: false` without errors.
 */
export function isBestEffortHistoryComplete(status: HistoryStatus): boolean {
  if (status.complete) return true;
  if (status.reason === 'unavailable' || status.reason === 'closed') return false;
  if (!Array.isArray(status.sources) || status.sources.length === 0) return false;
  return status.sources.every(
    source => source.complete || (source.error === undefined && !isRelaySourceId(source.id)),
  );
}

function normalizeFetchOptions(timeoutMsOrOptions?: number | FetchEventsOptions): {
  timeoutMs: number;
  allowIncomplete?: boolean;
  maxEvents: number;
} {
  if (typeof timeoutMsOrOptions === 'number') {
    return {
      timeoutMs: timeoutMsOrOptions,
      maxEvents: DEFAULT_MAX_COLLECTED_EVENTS,
    };
  }
  return {
    timeoutMs: timeoutMsOrOptions?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
    allowIncomplete: timeoutMsOrOptions?.allowIncomplete,
    maxEvents: timeoutMsOrOptions?.maxEvents ?? DEFAULT_MAX_COLLECTED_EVENTS,
  };
}

function isAcceptedHistoryStatus(status: HistoryStatus, allowIncomplete?: boolean): boolean {
  if (status.complete || allowIncomplete === true) return true;
  if (allowIncomplete === false) return false;
  return isBestEffortHistoryComplete(status);
}

/** A UI subscription survives backend replacement without opening another relay pool. */
export class EventSubscription {
  private readonly handlers: { [K in keyof EventHandlers]: Set<EventHandlers[K]> } = {
    event: new Set(), history: new Set(), close: new Set(),
  };
  private detach?: () => void;
  private boundBackend?: AppEventBackend;
  private generation = 0;
  private closed = false;
  readonly filters: Filter[];
  private readonly closeAfterHistory: boolean;
  private readonly release: () => void;

  constructor(filters: Filter[], closeAfterHistory: boolean, release: () => void) {
    this.filters = filters;
    this.closeAfterHistory = closeAfterHistory;
    this.release = release;
  }

  on<K extends keyof EventHandlers>(name: K, handler: EventHandlers[K]): this {
    if (!this.closed) this.handlers[name].add(handler);
    return this;
  }

  off<K extends keyof EventHandlers>(name: K, handler: EventHandlers[K]): this {
    this.handlers[name].delete(handler);
    return this;
  }

  bind(backend?: AppEventBackend): void {
    if (this.closed) return;
    if (backend && this.boundBackend === backend) return;
    const generation = ++this.generation;
    this.detach?.();
    this.detach = undefined;
    this.boundBackend = undefined;
    if (!backend) return;
    this.boundBackend = backend;
    const id = backend.subscribe(this.filters, event => {
      if (!this.closed && generation === this.generation) this.emit('event', event);
    }, status => {
      if (this.closed || generation !== this.generation) return;
      const completion = status ?? { complete: true, reason: 'eose' };
      try {
        this.emit('history', completion);
      } finally {
        if (this.closeAfterHistory) this.stop();
      }
    });
    if (this.closed || generation !== this.generation) {
      this.boundBackend = undefined;
      backend.unsubscribe(id);
    } else {
      this.detach = () => backend.unsubscribe(id);
    }
  }

  stop(): void {
    if (this.closed) return;
    this.closed = true;
    ++this.generation;
    this.detach?.();
    this.detach = undefined;
    this.boundBackend = undefined;
    this.release();
    this.emit('close');
    this.handlers.event.clear();
    this.handlers.history.clear();
    this.handlers.close.clear();
  }

  private emit<K extends keyof EventHandlers>(name: K, ...args: Parameters<EventHandlers[K]>): void {
    for (const handler of [...this.handlers[name]]) {
      (handler as (...values: Parameters<EventHandlers[K]>) => void)(...args);
    }
  }
}

/** Plain signed events and a single backend; keys remain in the app's existing session store. */
export class AppNostrClient {
  signer?: EventSigner;
  private backend?: AppEventBackend;
  private readonly subscriptions = new Set<EventSubscription>();
  private readonly ready = new Set<(backend: AppEventBackend) => void>();

  setBackend(backend?: AppEventBackend): void {
    if (this.backend === backend) return;
    this.backend = backend;
    for (const subscription of [...this.subscriptions]) subscription.bind(backend);
    if (backend) {
      const waiters = [...this.ready];
      this.ready.clear();
      for (const ready of waiters) ready(backend);
    }
  }

  subscribe(filters: Filter | Filter[], options: { closeAfterHistory?: boolean } = {}): EventSubscription {
    const subscription = new EventSubscription(
      structuredClone(Array.isArray(filters) ? filters : [filters]),
      options.closeAfterHistory ?? false,
      () => this.subscriptions.delete(subscription),
    );
    this.subscriptions.add(subscription);
    queueMicrotask(() => subscription.bind(this.backend));
    return subscription;
  }

  async fetchEvents(
    filters: Filter | Filter[],
    timeoutMsOrOptions: number | FetchEventsOptions = DEFAULT_FETCH_TIMEOUT_MS,
  ): Promise<Set<Event>> {
    const { timeoutMs, allowIncomplete, maxEvents } = normalizeFetchOptions(timeoutMsOrOptions);
    return this.collectEvents(filters, timeoutMs, undefined, maxEvents, allowIncomplete);
  }

  private collectEvents(
    filters: Filter | Filter[],
    timeoutMs: number,
    exactId?: string,
    maxEvents = DEFAULT_MAX_COLLECTED_EVENTS,
    allowIncomplete?: boolean,
  ): Promise<Set<Event>> {
    return new Promise((resolve, reject) => {
      const events = new Map<string, Event>();
      const subscription = this.subscribe(filters, { closeAfterHistory: true });
      const timer = setTimeout(() => {
        subscription.stop();
        if (events.size > 0 || allowIncomplete === true) resolve(new Set(events.values()));
        else reject(new Error('Event history is incomplete; try again when connected.'));
      }, timeoutMs);
      subscription.on('event', event => {
        if (events.size < maxEvents || events.has(event.id)) {
          events.set(event.id, event);
        }
        if (exactId === event.id) {
          clearTimeout(timer);
          subscription.stop();
          resolve(new Set([event]));
        }
      });
      subscription.on('history', status => {
        clearTimeout(timer);
        if (isAcceptedHistoryStatus(status, allowIncomplete) || events.size > 0) {
          resolve(new Set(events.values()));
        } else {
          reject(new Error(`Event history is incomplete (${status.reason}).`));
        }
      });
    });
  }

  async fetchEvent(
    idOrFilter: string | Filter,
    timeoutMsOrOptions: number | FetchEventOptions = DEFAULT_FETCH_TIMEOUT_MS,
  ): Promise<Event | null> {
    const { timeoutMs, allowIncomplete } = normalizeFetchOptions(timeoutMsOrOptions);
    const filter = typeof idOrFilter === 'string' ? { ids: [idOrFilter] } : idOrFilter;
    const id = filter.ids?.length === 1 ? filter.ids[0] : undefined;
    // A verified full ID identifies one immutable event; further history cannot replace it.
    const exactId = id && /^[0-9a-f]{64}$/.test(id) ? id : undefined;
    return new Promise((resolve, reject) => {
      let best: Event | null = null;
      const subscription = this.subscribe(filter, { closeAfterHistory: true });
      const timer = setTimeout(() => {
        subscription.stop();
        if (best || allowIncomplete === true) resolve(best);
        else reject(new Error('Event history is incomplete; try again when connected.'));
      }, timeoutMs);
      subscription.on('event', event => {
        if (
          !best
          || event.created_at > best.created_at
          || (event.created_at === best.created_at && event.id < best.id)
        ) {
          best = event;
        }
        if (exactId === event.id) {
          clearTimeout(timer);
          subscription.stop();
          resolve(event);
        }
      });
      subscription.on('history', status => {
        clearTimeout(timer);
        if (isAcceptedHistoryStatus(status, allowIncomplete) || best) resolve(best);
        else reject(new Error(`Event history is incomplete (${status.reason}).`));
      });
    });
  }

  async signEvent(draft: Partial<EventTemplate> & Pick<EventTemplate, 'kind'>): Promise<Event> {
    const signer = this.signer;
    if (!signer) throw new Error('Sign in before publishing.');
    const signed = await signer.signEvent({
      kind: draft.kind,
      created_at: draft.created_at ?? Math.floor(Date.now() / 1000),
      tags: draft.tags?.map(tag => [...tag]) ?? [],
      content: draft.content ?? '',
    });
    if (signer !== this.signer) throw new Error('Profile changed before signing completed.');
    return signed;
  }

  async publish(event: Event, checkCurrent?: () => void): Promise<unknown> {
    const backend = await this.waitForBackend();
    checkCurrent?.();
    return backend.publish(event);
  }

  async publishEvent(draft: Partial<EventTemplate> & Pick<EventTemplate, 'kind'>): Promise<Event> {
    const signer = this.signer;
    const event = await this.signEvent(draft);
    const backend = await this.waitForBackend();
    if (signer !== this.signer) throw new Error('Profile changed before publication.');
    await backend.publish(event);
    return event;
  }

  private waitForBackend(): Promise<AppEventBackend> {
    if (this.backend) return Promise.resolve(this.backend);
    return new Promise((resolve, reject) => {
      const ready = (backend: AppEventBackend) => {
        clearTimeout(timer);
        resolve(backend);
      };
      const timer = setTimeout(() => {
        this.ready.delete(ready);
        reject(new Error('Event storage is not ready.'));
      }, 10_000);
      this.ready.add(ready);
    });
  }
}
