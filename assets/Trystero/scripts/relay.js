import { SimplePool, generateSecretKey, getPublicKey, finalizeEvent, verifyEvent, nip44 } from '../vendor/nostr.js?v=4';
import { validName } from './room.mjs?v=4';

// Fallback for public community rooms. Only discovery and
// departure are public. Profiles, receipts and text use signed NIP-44 envelopes.
const kind = 26287; // NIP-01 ephemeral event range
const now = () => Math.floor(Date.now() / 1000);

export function connect({ name, secret, nickname, urls, onMember, onLeave, onMessage, onTyping, onFailure }) {
  if (secret) throw new Error('Private rooms require WebRTC');
  const pool = new SimplePool({ enableReconnect: true });
  const key = generateSecretKey();
  const self = getPublicKey(key);
  const peers = new Map();
  const pending = new Map();
  let topic;
  let subscription;
  let retry;
  let closed = false;
  let lastTyping = 0;

  // Sent exclusively over Trystero's per-user state. A direct peer must
  // prove it owns the relay key before the two connections can be merged.
  const binding = {
    create(userId) {
      return finalizeEvent({
        kind, tags: [], created_at: now(),
        content: JSON.stringify(['dianbingx/session', name, userId]),
      }, key);
    },
    read(proof, userId) {
      if (proof?.kind !== kind || proof.content !== JSON.stringify(['dianbingx/session', name, userId])) return;
      if (proof.pubkey !== self && verifyEvent(proof)) return proof.pubkey;
    },
  };

  function sign(content, recipient) {
    const tags = [['x', topic]];
    if (recipient) tags.push(['p', recipient]);
    return finalizeEvent({ kind, content, tags, created_at: now() }, key);
  }

  function publish(event) {
    return Promise.any(pool.publish(urls, event));
  }

  function sendTo(id, type, value, messageId) {
    const conversation = peers.get(id)?.key ?? nip44.utils.getConversationKey(key, id);
    const content = nip44.encrypt(JSON.stringify({ type, value, messageId }), conversation);
    const event = sign(content, id);
    if (type !== 'text') return publish(event);
    // Relay acceptance alone doesn't mean the recipient has the message.
    return new Promise((resolve, reject) => {
      const finish = ok => {
        clearTimeout(timer);
        pending.delete(event.id);
        if (ok) resolve();
        else reject(new Error('No receipt'));
      };
      const timer = setTimeout(() => finish(false), 8000);
      pending.set(event.id, { id, finish });
      publish(event).catch(() => finish(false));
    });
  }

  function remove(id) {
    if (peers.delete(id) && !closed) onLeave(id);
  }

  // SimplePool verifies signatures and suppresses duplicate event IDs across relays.
  function receive(event) {
    const { pubkey: id, content, tags, created_at } = event;
    if (closed || id === self || Math.abs(now() - created_at) > 60 ||
        content.length > 48000 || tags[0]?.[1] !== topic) return;
    const peer = peers.get(id);
    if (content === 'leave') return remove(id);
    if (!peer && peers.size >= 32) return;
    if (content === 'hello') {
      if (peer) peer.seen = Date.now();
      else sendTo(id, 'profile', nickname).catch(() => {});
      return;
    }
    if (tags[1]?.[0] !== 'p' || tags[1][1] !== self) return;
    const conversation = peer?.key ?? nip44.utils.getConversationKey(key, id);
    const { type, value, messageId } = JSON.parse(nip44.decrypt(content, conversation));
    if (type === 'profile' && validName(value)) {
      peers.set(id, { key: conversation, seen: Date.now() });
      onMember(id, value);
      if (!peer) sendTo(id, 'profile', nickname).catch(() => {});
    } else if (peer) {
      peer.seen = Date.now();
      if (type === 'text' && typeof value === 'string' && value.trim() && value.length <= 4000) {
        onMessage(id, value, messageId);
        sendTo(id, 'receipt', event.id).catch(() => {});
      } else if (type === 'receipt' && pending.get(value)?.id === id) {
        pending.get(value).finish(true);
      } else if (type === 'typing') {
        onTyping(id);
      }
    }
  }

  function heartbeat() {
    if (closed || !topic) return;
    for (const [id, peer] of peers) {
      if (Date.now() - peer.seen > 45000) remove(id);
    }
    publish(sign('hello')).catch(() => {});
  }

  function subscribe() {
    if (closed) return;
    subscription = pool.subscribe(urls, { kinds: [kind], '#x': [topic], since: now() - 60 }, {
      onevent(event) {
        try { receive(event); } catch { /* Ignore malformed or undecryptable events. */ }
      },
      oneose: heartbeat,
      onclose() {
        // An initial connection timeout can leave a pool without any subscriptions.
        if (!closed) retry = setTimeout(subscribe, 10000);
      },
    });
    heartbeat();
  }

  const room = new TextEncoder().encode('dianbingx.github.io/community/v1/' + name);
  crypto.subtle.digest('SHA-256', room).then(bytes => {
    if (closed) return;
    topic = Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
    subscribe();
  }).catch(() => { if (!closed) onFailure('init-failed'); });
  const pulse = setInterval(heartbeat, 12000);
  const warmup = setTimeout(heartbeat, 2500);
  window.addEventListener('online', heartbeat);

  return {
    binding,
    connected: () => [...pool.listConnectionStatus().values()].some(Boolean),
    send: (body, id, messageId) => sendTo(id, 'text', body, messageId),
    async typing(ids) {
      if (Date.now() - lastTyping < 3000) return;
      lastTyping = Date.now();
      await Promise.any(ids.map(id => sendTo(id, 'typing', true)));
    },
    async rename(value) {
      nickname = value;
      if (peers.size) await Promise.any(Array.from(peers.keys(), id => sendTo(id, 'profile', nickname)));
    },
    close() {
      closed = true;
      clearTimeout(retry);
      clearInterval(pulse);
      clearTimeout(warmup);
      window.removeEventListener('online', heartbeat);
      for (const { finish } of pending.values()) finish(false);
      peers.clear();
      subscription?.close();
      if (topic && [...pool.listConnectionStatus().values()].some(Boolean)) {
        const timeout = new Promise(resolve => setTimeout(resolve, 800));
        Promise.race([publish(sign('leave')), timeout]).catch(() => {}).finally(() => pool.destroy());
      } else pool.destroy();
    },
  };
}
