import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppNostrClient, isBestEffortHistoryComplete } from './nostr.ts';

function backend() {
  const subscriptions = new Map();
  const published = [];
  return {
    subscriptions, published,
    subscribe(filters, event, history) {
      const id = String(Math.random());
      subscriptions.set(id, { filters, event, history });
      return id;
    },
    unsubscribe(id) { subscriptions.delete(id); },
    async publish(event) { published.push(event); return { queued: true, remoteAccepted: false }; },
  };
}

test('subscriptions survive late startup and backend replacement without stale delivery', async () => {
  const client = new AppNostrClient();
  const received = [];
  const subscription = client.subscribe({ kinds: [0] }).on('event', event => received.push(event));
  await Promise.resolve();
  const first = backend();
  client.setBackend(first);
  const old = [...first.subscriptions.values()][0];
  old.event({ id: 'first' });
  const second = backend();
  client.setBackend(second);
  assert.equal(first.subscriptions.size, 0);
  old.event({ id: 'stale' });
  [...second.subscriptions.values()][0].event({ id: 'second' });
  subscription.stop();
  assert.equal(second.subscriptions.size, 0);
  assert.deepEqual(received, [{ id: 'first' }, { id: 'second' }]);
});

test('a partial history cannot be mistaken for a complete empty result', async () => {
  const client = new AppNostrClient();
  const source = backend();
  client.setBackend(source);
  const pending = client.fetchEvents({ kinds: [30078] });
  await Promise.resolve();
  [...source.subscriptions.values()][0].history({ complete: false, reason: 'timeout' });
  await assert.rejects(pending, /incomplete/);
  assert.equal(source.subscriptions.size, 0);
});

test('a profile change cancels a signed publication waiting for its backend', async () => {
  const client = new AppNostrClient();
  client.signer = { getPublicKey: () => 'alice', signEvent: async draft => ({ ...draft, pubkey: 'alice', id: 'signed', sig: 'sig' }) };
  const pending = client.publishEvent({ kind: 1, content: 'hello' });
  await Promise.resolve();
  await Promise.resolve();
  client.signer = undefined;
  const source = backend();
  client.setBackend(source);
  await assert.rejects(pending, /Profile changed/);
  assert.deepEqual(source.published, []);
});

test('publishing preserves the backend receipt instead of claiming remote success', async () => {
  const client = new AppNostrClient();
  client.setBackend(backend());
  assert.deepEqual(await client.publish({ id: 'signed' }), { queued: true, remoteAccepted: false });
});

test('cached events remain readable when the network history times out', async () => {
  const client = new AppNostrClient();
  const source = backend();
  client.setBackend(source);
  const pending = client.fetchEvents({ kinds: [1] });
  await Promise.resolve();
  const sub = [...source.subscriptions.values()][0];
  sub.event({ id: 'saved' });
  sub.history({ complete: false, reason: 'timeout' });
  assert.deepEqual([...await pending], [{ id: 'saved' }]);
  assert.equal(source.subscriptions.size, 0);
});

test('exact ID lookup resolves a retained event before slow network history completes', async () => {
  const client = new AppNostrClient();
  const source = backend();
  client.setBackend(source);
  const event = { id: 'a'.repeat(64), created_at: 1 };
  const pending = client.fetchEvent(event.id);
  await Promise.resolve();
  const sub = [...source.subscriptions.values()][0];
  sub.event(event);
  // A cache hit must release its subscription without waiting for EOSE.
  const releasedBeforeHistory = source.subscriptions.size === 0;
  sub.history({ complete: true, reason: 'eose' });
  assert.equal(await pending, event);
  assert.equal(releasedBeforeHistory, true);
});

test('prefix and replaceable lookups retain complete-history newest-event selection', async () => {
  for (const filter of ['a'.repeat(8), { kinds: [0], authors: ['b'.repeat(64)] }]) {
    const client = new AppNostrClient();
    const source = backend();
    client.setBackend(source);
    const pending = client.fetchEvent(filter);
    await Promise.resolve();
    const sub = [...source.subscriptions.values()][0];
    sub.event({ id: 'a'.repeat(64), created_at: 1 });
    assert.equal(source.subscriptions.size, 1);
    const newest = { id: 'a'.repeat(63) + 'b', created_at: 2 };
    sub.event(newest);
    sub.history({ complete: true, reason: 'eose' });
    assert.equal(await pending, newest);
    assert.equal(source.subscriptions.size, 0);
  }
});

test('relay-free best-effort P2P history settles cleanly without errors while preserving relay/error rejections', async () => {
  assert.equal(isBestEffortHistoryComplete({ complete: true, reason: 'eose' }), true);
  assert.equal(isBestEffortHistoryComplete({ complete: false, reason: 'timeout' }), false);
  assert.equal(isBestEffortHistoryComplete({ complete: false, reason: 'unavailable', sources: [] }), false);
  assert.equal(
    isBestEffortHistoryComplete({
      complete: false,
      reason: 'timeout',
      sources: [{ id: 'fips', complete: false }],
    }),
    true,
  );
  assert.equal(
    isBestEffortHistoryComplete({
      complete: false,
      reason: 'timeout',
      sources: [
        { id: 'wss://relay.ditto.pub/', complete: true },
        { id: 'fips', complete: false },
      ],
    }),
    true,
  );
  assert.equal(
    isBestEffortHistoryComplete({
      complete: false,
      reason: 'timeout',
      sources: [{ id: 'wss://relay.example/', complete: false }],
    }),
    false,
  );
  assert.equal(
    isBestEffortHistoryComplete({
      complete: false,
      reason: 'timeout',
      sources: [{ id: 'wss://relay.example/', complete: false, error: '' }],
    }),
    false,
  );
  assert.equal(
    isBestEffortHistoryComplete({
      complete: false,
      reason: 'timeout',
      sources: [{ id: 'fips', complete: false, error: 'FIPS pubsub query deadline exceeded' }],
    }),
    false,
  );
  assert.equal(
    isBestEffortHistoryComplete({
      complete: false,
      reason: 'closed',
      sources: [{ id: 'fips', complete: false }],
    }),
    false,
  );

  // Relay-free FIPS P2P empty result resolves cleanly in fetchEvents and fetchEvent.
  const client = new AppNostrClient();
  const source = backend();
  client.setBackend(source);

  const eventsPending = client.fetchEvents({ kinds: [1], authors: ['b'.repeat(64)] });
  await Promise.resolve();
  [...source.subscriptions.values()][0].history({
    complete: false,
    reason: 'timeout',
    sources: [{ id: 'fips', complete: false }],
  });
  assert.deepEqual([...await eventsPending], []);
  assert.equal(source.subscriptions.size, 0);

  const singlePending = client.fetchEvent({ kinds: [0], authors: ['b'.repeat(64)] });
  await Promise.resolve();
  [...source.subscriptions.values()][0].history({
    complete: false,
    reason: 'timeout',
    sources: [{ id: 'fips', complete: false }],
  });
  assert.equal(await singlePending, null);
  assert.equal(source.subscriptions.size, 0);

  // Strict callers can opt out with allowIncomplete: false.
  const strictPending = client.fetchEvents(
    { kinds: [30078], authors: ['b'.repeat(64)] },
    { allowIncomplete: false },
  );
  await Promise.resolve();
  [...source.subscriptions.values()][0].history({
    complete: false,
    reason: 'timeout',
    sources: [{ id: 'fips', complete: false }],
  });
  await assert.rejects(strictPending, /incomplete/);

  // Relay errors and timeouts still reject by default.
  for (const status of [
    { complete: false, reason: 'unavailable', sources: [] },
    {
      complete: false,
      reason: 'unavailable',
      sources: [{ id: 'wss://relay.example/', complete: false, error: 'WebSocket closed' }],
    },
    {
      complete: false,
      reason: 'timeout',
      sources: [{ id: 'wss://relay.example/', complete: false, error: 'Historical query is incomplete' }],
    },
    {
      complete: false,
      reason: 'timeout',
      sources: [{ id: 'fips', complete: false, error: 'deadline exceeded' }],
    },
  ]) {
    const failedEvents = client.fetchEvents({ kinds: [30078] });
    await Promise.resolve();
    [...source.subscriptions.values()][0].history(status);
    await assert.rejects(failedEvents, /incomplete/);

    const failedSingle = client.fetchEvent({ kinds: [0], authors: ['b'.repeat(64)] });
    await Promise.resolve();
    [...source.subscriptions.values()][0].history(status);
    await assert.rejects(failedSingle, /incomplete/);
  }
});

test('allowIncomplete resolves empty results on unavailable status and timeout in fetchEvents and fetchEvent', async () => {
  const client = new AppNostrClient();
  const source = backend();
  client.setBackend(source);

  const unavailableEvents = client.fetchEvents({ kinds: [1] }, { allowIncomplete: true });
  await Promise.resolve();
  [...source.subscriptions.values()][0].history({ complete: false, reason: 'unavailable', sources: [] });
  assert.deepEqual([...await unavailableEvents], []);
  assert.equal(source.subscriptions.size, 0);

  const unavailableEvent = client.fetchEvent({ kinds: [0], authors: ['b'.repeat(64)] }, { allowIncomplete: true });
  await Promise.resolve();
  [...source.subscriptions.values()][0].history({ complete: false, reason: 'unavailable', sources: [] });
  assert.equal(await unavailableEvent, null);
  assert.equal(source.subscriptions.size, 0);

  const timedOutEvents = await client.fetchEvents({ kinds: [1] }, { timeoutMs: 15, allowIncomplete: true });
  assert.deepEqual([...timedOutEvents], []);
  assert.equal(source.subscriptions.size, 0);

  const timedOutEvent = await client.fetchEvent({ kinds: [0] }, { timeoutMs: 15, allowIncomplete: true });
  assert.equal(timedOutEvent, null);
  assert.equal(source.subscriptions.size, 0);

  // Without allowIncomplete, client timeout still rejects.
  await assert.rejects(client.fetchEvent({ kinds: [0] }, 15), /incomplete/);
  assert.equal(source.subscriptions.size, 0);
});
