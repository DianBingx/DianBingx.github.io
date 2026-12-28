import { connect as connectDirect } from './direct.js?v=4';
import { connect as connectRelay } from './relay.js?v=4';

// A participant may have two paths. Only a verified binding from direct.js
// can merge a Trystero user with a relay session. Nicknames are not unique.
export function connect(options) {
  if (options.secret || !options.community) throw new Error('Community rooms only');
  const peers = new Map();
  const directIds = new Map();
  const seen = new Set();
  let closed = false;
  let direct;
  let directFailed = !window.RTCPeerConnection || !Promise.withResolvers;
  let relayFailed = false;

  function show(peer) {
    if (closed) return;
    clearTimeout(peer.timer);
    peer.visible = true;
    options.onMember(peer.id, peer.directName || peer.relayName);
  }

  function add(id, name, userId) {
    const peer = peers.get(id) || { id, retryAt: 0 };
    peers.set(id, peer);
    if (userId) {
      peer.direct = userId;
      peer.directName = name;
      peer.retryAt = 0;
    } else peer.relayName = name;
    // Allow the direct handshake to finish before enabling the fallback.
    if (peer.direct || peer.visible || directFailed) show(peer);
    else peer.timer ??= setTimeout(() => show(peer), 2500);
  }

  function remove(id, isDirect) {
    const peer = peers.get(id);
    if (!peer) return;
    if (isDirect) {
      peer.direct = null;
      peer.directName = null;
    } else peer.relayName = null;
    if (peer.direct || peer.relayName) {
      show(peer);
      return;
    }
    clearTimeout(peer.timer);
    peers.delete(id);
    if (peer.visible) options.onLeave(id);
  }

  function receive(id, body, messageId) {
    const peer = peers.get(id);
    if (!peer || closed) return;
    // A lost direct receipt can cause the same message to arrive via relay.
    if (typeof messageId === 'string' && messageId.length <= 64) {
      const key = id + '/' + messageId;
      if (seen.has(key)) return;
      seen.add(key);
      if (seen.size > 512) seen.delete(seen.values().next().value);
    }
    if (!peer.visible) show(peer);
    options.onMessage(id, body);
  }

  function typing(id) {
    if (peers.get(id)?.visible) options.onTyping(id);
  }

  const relay = connectRelay({
    ...options,
    onMember: (id, name) => add(id, name),
    onLeave: id => remove(id, false),
    onTyping: typing,
    onMessage: receive,
    onFailure() {
      relayFailed = true;
      if (directFailed) options.onFailure('init-failed');
    },
  });

  if (!directFailed) {
    direct = connectDirect({
      ...options,
      binding: relay.binding,
      onMember(userId, name, relayId) {
        const id = relayId || userId;
        const previous = directIds.get(userId);
        if (previous && previous !== id) remove(previous, true);
        directIds.set(userId, id);
        add(id, name, userId);
      },
      onLeave(userId) {
        const id = directIds.get(userId);
        directIds.delete(userId);
        remove(id, true);
      },
      onTyping: userId => typing(directIds.get(userId)),
      onMessage: (userId, body, messageId) => receive(directIds.get(userId), body, messageId),
      onFailure(code) {
        if (code === 'init-failed') {
          directFailed = true;
          if (relayFailed) options.onFailure(code);
        }
        if (code !== 'relay-failed') {
          for (const peer of peers.values()) if (!peer.visible) show(peer);
        }
      },
    });
  }

  const online = () => [...peers.values()].filter(peer => peer.visible);
  const preferDirect = peer => peer.direct && (!peer.relayName || peer.retryAt <= Date.now());

  async function deliver(peer, body, messageId) {
    if (preferDirect(peer)) {
      try {
        await direct.send(body, peer.direct, messageId);
        return;
      } catch (error) {
        if (closed || !peer.relayName) throw error;
        peer.retryAt = Date.now() + 15000;
      }
    }
    await relay.send(body, peer.id, messageId);
  }

  return {
    connected: () => direct?.connected() || relay.connected(),
    label() {
      const list = online();
      const count = list.filter(preferDirect).length;
      if (!list.length) return '公开活动室';
      if (!count) return '加密中继';
      return count === list.length ? '直连' : '直连 + 加密中继';
    },
    async send(body) {
      const messageId = crypto.randomUUID();
      const tasks = online().map(peer => deliver(peer, body, messageId));
      await Promise.any(tasks);
      Promise.allSettled(tasks).then(results => {
        if (!closed && results.some(result => result.status === 'rejected')) {
          options.toast('部分成员未确认收到消息');
        }
      });
    },
    async typing() {
      const ids = [];
      const viaRelay = [];
      for (const peer of online()) {
        if (preferDirect(peer)) ids.push(peer.direct);
        else viaRelay.push(peer.id);
      }
      if (ids.length) direct.typing(ids).catch(() => {});
      if (viaRelay.length) await relay.typing(viaRelay);
    },
    async rename(value) {
      const updates = [];
      if (!directFailed) updates.push(direct.rename(value));
      if (!relayFailed) updates.push(relay.rename(value));
      await Promise.any(updates);
    },
    close() {
      closed = true;
      for (const peer of peers.values()) clearTimeout(peer.timer);
      peers.clear();
      directIds.clear();
      direct?.close();
      relay.close();
    },
  };
}
