const RELAY_DITTO = 'wss://relay.ditto.pub';
const RELAY_DAMUS = 'wss://relay.damus.io';
const RELAY_PRIMAL = 'wss://relay.primal.net';
const RELAY_SNORT = 'wss://relay.snort.social';
const RELAY_TEMP = 'wss://temp.iris.to';
// Both keep old replaceable events, such as tree roots, and support negentropy sync (NIP-77).
const RELAY_VAULT = 'wss://vault.iris.to';
const RELAY_NOSTR_NET = 'wss://relay.nostr.net';

const IRIS_HASHTREE_APP_BASE_RELAYS = [
  RELAY_DITTO,
  RELAY_DAMUS,
  RELAY_PRIMAL,
  RELAY_SNORT,
  RELAY_TEMP,
  RELAY_VAULT,
  RELAY_NOSTR_NET,
];

export const DEFAULT_PUBLIC_RELAYS = [...IRIS_HASHTREE_APP_BASE_RELAYS];

export const DEFAULT_TREE_ROOT_RELAYS = [...IRIS_HASHTREE_APP_BASE_RELAYS];

export const DEFAULT_HISTORY_RELAYS = [...IRIS_HASHTREE_APP_BASE_RELAYS];

export const DEFAULT_E2E_PRODUCTION_RELAYS = [...IRIS_HASHTREE_APP_BASE_RELAYS];

/**
 * Relays that used to be in the defaults and no longer answer. A viewer may
 * still have a saved list that includes them: an app that treats "exactly the
 * shipped set" specially (the public graph bootstrap, for one) should treat a
 * saved list that differs only by these the same way.
 */
export const RETIRED_PUBLIC_RELAYS = ['wss://relay.nostr.band'];

/**
 * Earlier shipped default lists. A viewer who changed another network setting has
 * one of these saved in full without having chosen it, so an app that treats
 * "exactly the shipped set" specially should accept these too. The lists from
 * before Ditto are left out: apps keep treating those as the viewer's own scope.
 */
export const EARLIER_PUBLIC_RELAY_LISTS: readonly (readonly string[])[] = [
  [RELAY_DITTO, RELAY_DAMUS, RELAY_PRIMAL, RELAY_SNORT, RELAY_TEMP],
  [RELAY_DITTO, RELAY_DAMUS, RELAY_PRIMAL, ...RETIRED_PUBLIC_RELAYS, RELAY_SNORT, RELAY_TEMP],
];
