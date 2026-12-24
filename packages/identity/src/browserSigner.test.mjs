import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocketServer } from 'ws';
import { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent, nip44 } from 'nostr-tools';
import { pairBrowserSigner, restoreBrowserSigner, isBrowserSignerSession } from './browserSigner.ts';

test('pairs, restores offline, signs and encrypts with a single-use link on the selected relay', async t => {
  const relay = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(relay, 'listening');
  t.after(() => { for (const socket of relay.clients) socket.terminate(); relay.close(); });
  const remote = generateSecretKey();
  let owner = generateSecretKey();
  const requests = [];
  relay.on('connection', socket => {
    let subscription;
    socket.on('message', raw => {
      const [type, value] = JSON.parse(raw);
      if (type === 'REQ') { subscription = value; return; }
      if (type !== 'EVENT') return;
      assert.ok(subscription, 'REQ precedes EVENT on the same socket');
      assert.equal(verifyEvent(value), true);
      socket.send(JSON.stringify(['OK', value.id, true, '']));
      const conversation = nip44.v2.utils.getConversationKey(remote, value.pubkey);
      const { method, params, id } = JSON.parse(nip44.v2.decrypt(value.content, conversation));
      requests.push({ method, params });
      let result;
      switch (method) {
        case 'connect': result = 'ack'; break;
        case 'get_public_key': result = getPublicKey(owner); break;
        case 'switch_relays': result = 'null'; break;
        case 'sign_event': result = JSON.stringify(finalizeEvent(JSON.parse(params[0]), owner)); break;
        case 'nip44_encrypt': result = nip44.v2.encrypt(params[1], nip44.v2.utils.getConversationKey(owner, params[0])); break;
        case 'nip44_decrypt': result = nip44.v2.decrypt(params[1], nip44.v2.utils.getConversationKey(owner, params[0])); break;
        default: assert.fail(method);
      }
      const reply = finalizeEvent({ kind: 24133, tags: [['p', value.pubkey]], created_at: Math.floor(Date.now()/1000),
        content: nip44.v2.encrypt(JSON.stringify({ id, result }), conversation) }, remote);
      socket.send(JSON.stringify(['EVENT', subscription, reply]));
    });
  });
  const url = 'ws://127.0.0.1:' + relay.address().port;
  const connection = 'bunker://' + getPublicKey(remote) + '?relay=' + encodeURIComponent(url) + '&secret=once';
  const session = await pairBrowserSigner(connection, { name: 'Test', permissions: 'sign_event,nip44_encrypt,nip44_decrypt' });
  assert.ok(!JSON.stringify(session).includes('once'));
  assert.equal(isBrowserSignerSession({ ...session, connection }), false);
  const signer = restoreBrowserSigner(JSON.parse(JSON.stringify(session)));
  assert.equal(signer.getPublicKey(), getPublicKey(owner));
  const draft = { kind: 1, content: 'local test', created_at: 100, tags: [] };
  assert.equal((await signer.signEvent(draft)).id, finalizeEvent(draft, owner).id);
  const encrypted = await signer.nip44Encrypt(session.pubkey, 'private');
  assert.equal(await signer.nip44Decrypt(session.pubkey, encrypted), 'private');
  owner = generateSecretKey();
  await assert.rejects(signer.signEvent(draft));
  assert.equal(requests.at(-1).method, 'get_public_key');
  assert.equal(requests.filter(x => x.method === 'connect').length, 1);
});

test('browser transport fails promptly when relay rejects published event with OK false', async t => {
  const relay = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(relay, 'listening');
  t.after(() => { for (const socket of relay.clients) socket.terminate(); relay.close(); });
  const remote = generateSecretKey();
  let sent = 0;
  relay.on('connection', socket => {
    socket.on('message', raw => {
      const [type, value] = JSON.parse(raw);
      if (type === 'REQ') {
        socket.send('not-valid-json');
        socket.send(JSON.stringify(['NOTICE', 'hi']));
        return;
      }
      if (type === 'EVENT') {
        sent += 1;
        socket.send(JSON.stringify(['OK', value.id, false, 'blocked']));
      }
    });
  });
  const url = 'ws://127.0.0.1:' + relay.address().port;
  const connection = 'bunker://' + getPublicKey(remote) + '?relay=' + encodeURIComponent(url) + '&secret=once';
  const started = Date.now();
  await assert.rejects(pairBrowserSigner(connection), /Signer request failed/);
  assert.ok(Date.now() - started < 2000, 'should fail promptly instead of waiting for RPC timeout');
  await new Promise(resolve => setTimeout(resolve, 1_500));
  assert.equal(sent, 1, 'a refused request is not sent again');
});

/** A relay with a signer behind it. It logs every frame it receives. */
async function signerRelay(t, { remote = generateSecretKey(), delay = 0, ok = true, answers = true, approveAfter = 0 } = {}) {
  const frames = [];
  const relay = new WebSocketServer({
    host: '127.0.0.1', port: 0,
    verifyClient: (_info, allow) => { frames.push('connect'); setTimeout(() => allow(true), delay); },
  });
  await once(relay, 'listening');
  t.after(() => { for (const socket of relay.clients) socket.terminate(); relay.close(); });
  relay.on('connection', socket => {
    let subscription;
    socket.on('message', raw => {
      const [type, value] = JSON.parse(raw);
      frames.push(type);
      if (type === 'REQ') subscription = value;
      if (type !== 'EVENT') return;
      if (ok) socket.send(JSON.stringify(['OK', value.id, true, '']));
      if (!answers) return;
      const conversation = nip44.v2.utils.getConversationKey(remote, value.pubkey);
      const { method, id } = JSON.parse(nip44.v2.decrypt(value.content, conversation));
      const result = method === 'connect' ? 'ack' : method === 'get_public_key' ? getPublicKey(remote) : 'null';
      const reply = finalizeEvent({ kind: 24133, created_at: Math.floor(Date.now() / 1000), tags: [['p', value.pubkey]],
        content: nip44.v2.encrypt(JSON.stringify({ id, result }), conversation) }, remote);
      // Relays do not keep replies: one sent before the subscription is lost.
      setTimeout(() => { if (subscription) socket.send(JSON.stringify(['EVENT', subscription, reply])); }, method === 'connect' ? approveAfter : 0);
    });
  });
  return { frames, remote, url: 'ws://127.0.0.1:' + relay.address().port };
}
const bunker = (remote, ...urls) => 'bunker://' + getPublicKey(remote) + '?' + urls.map(url => 'relay=' + encodeURIComponent(url)).join('&') + '&secret=once';

test('listens before each request and sends each one once, also on a relay that connects later', async t => {
  const fast = await signerRelay(t, { answers: false });
  const slow = await signerRelay(t, { remote: fast.remote, delay: 300 });
  const session = await pairBrowserSigner(bunker(fast.remote, 'ws://127.0.0.1:1', fast.url, slow.url));
  assert.equal(session.pubkey, getPublicKey(fast.remote));
  for (const { frames } of [fast, slow]) {
    assert.deepEqual(frames.filter(frame => frame !== 'CLOSE'), ['connect', 'REQ', 'EVENT', 'EVENT', 'EVENT']);
  }
});

test('waits for a person to approve, also when the relay never confirms the request', async t => {
  const { url, remote, frames } = await signerRelay(t, { ok: false, approveAfter: 5_000 });
  const session = await pairBrowserSigner(bunker(remote, url));
  assert.equal(session.pubkey, getPublicKey(remote));
  assert.equal(frames.filter(frame => frame === 'EVENT').length, 3);
});

test('sends nothing after the request was cancelled while connecting', async t => {
  const { url, remote, frames } = await signerRelay(t, { delay: 300 });
  const controller = new AbortController();
  const pairing = pairBrowserSigner(bunker(remote, url), { signal: controller.signal });
  setTimeout(() => controller.abort(), 150);
  await assert.rejects(pairing, { name: 'AbortError' });
  await new Promise(resolve => setTimeout(resolve, 500));
  assert.deepEqual(frames, ['connect']);
});
