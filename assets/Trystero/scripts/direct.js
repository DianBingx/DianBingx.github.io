import { joinRoom, getRelaySockets } from '../vendor/trystero.js';
import { validName } from './room.mjs?v=4';

export function connect({
  name, secret, nickname, urls, binding, onMember, onLeave, onMessage, onTyping, onFailure, onDial,
}) {
  const controller = new AbortController();
  const { signal } = controller;
  const members = new Map();
  let room, profiles, messages, typing, bindings, confirmed;

  // Trystero constructs a connection when it discovers a peer, before user join.
  function PeerConnection(config) {
    const connection = new RTCPeerConnection(config);
    if (!signal.aborted) onDial();
    return connection;
  }

  function close() {
    if (signal.aborted) return;
    controller.abort();
    for (const member of members.values()) clearTimeout(member.timer);
    members.clear();
    return room?.leave().catch(() => {});
  }

  function announce(userId, allowLegacy = false) {
    const member = members.get(userId);
    if (!member) return;
    const proof = bindings?.get(userId);
    if (proof && !member.relayId) {
      member.relayId = binding.read(proof, userId);
    }
    if (!member.relayId && binding && !allowLegacy && !member.visible) return;
    clearTimeout(member.timer);
    member.visible = true;
    onMember(userId, profiles.get(userId) || '新成员', member.relayId);
  }

  function initFailed() {
    if (signal.aborted) return;
    close();
    onFailure('init-failed');
  }

  try {
    room = joinRoom({
      appId: 'dianbingx.github.io/trystero',
      identity: 'none',
      relayConfig: { urls },
      password: secret,
      maxReceiveBytes: 32 * 1024,
      // Include ICE candidates in SDP so a dropped candidate event cannot strand a peer.
      trickleIce: false,
      rtcPolyfill: PeerConnection,
    }, (secret ? 'private/' : 'public/') + name);
    profiles = room.makeUserState('nickname', '', {
      maxBytes: 192, validate: value => validName(value),
    });
    messages = room.makeAction('chat');
    typing = room.makeAction('typing');

    if (binding) {
      bindings = room.makeUserState('session-proof', null, { maxBytes: 1024 });
      bindings.onChange((_, { userId }) => announce(userId), { signal });
      confirmed = room.makeAction('chat-ack', { kind: 'request' });
      confirmed.onRequest((body, { userId, metadata }) => {
        if (!members.get(userId)?.relayId || typeof body !== 'string' ||
            !body.trim() || body.length > 4000 || typeof metadata !== 'string' || metadata.length > 64) return false;
        onMessage(userId, body, metadata);
        return true;
      }, { signal });
    }
    room.onUserJoin(({ userId }) => {
      const member = {};
      members.set(userId, member);
      announce(userId);
      // Old direct-only clients don't publish a session proof.
      if (!member.visible) member.timer = setTimeout(() => announce(userId, true), 1500);
    }, { signal });
    profiles.onChange((_, { userId, removed }) => {
      if (!removed) announce(userId);
    }, { signal });
    room.onUserLeave(({ userId }) => {
      const member = members.get(userId);
      clearTimeout(member?.timer);
      if (members.delete(userId) && member.visible) onLeave(userId);
    }, { signal });
    room.onError(({ code }) => onFailure(code), { signal });
    messages.onMessage((body, { userId }) => {
      if (members.has(userId) && typeof body === 'string' && body.length <= 4000 && body.trim()) {
        if (!members.get(userId).visible) announce(userId, true);
        onMessage(userId, body);
      }
    }, { signal });
    typing.onMessage((active, { userId }) => {
      if (active === true && members.get(userId)?.visible) onTyping(userId);
    }, { signal });
    room.ready.then(async () => {
      if (signal.aborted) return;
      await profiles.set(nickname);
      if (binding && !signal.aborted) {
        const { userId } = await room.getSelf();
        if (!signal.aborted) await bindings.set(binding.create(userId));
      }
    }).catch(initFailed);
  } catch {
    queueMicrotask(initFailed);
  }

  return {
    async send(body, target, messageId) {
      signal.throwIfAborted();
      if (!members.size) throw new Error('No connected peers');
      if (target && members.get(target)?.relayId) {
        const received = await confirmed.request(body, { target, metadata: messageId, timeoutMs: 3000, signal });
        if (!received) throw new Error('Peer not ready');
      } else await messages.send(body, { signal, target });
    },
    async typing(target) {
      if (members.size) await typing.send(true, { signal, target });
    },
    async rename(value) {
      signal.throwIfAborted();
      nickname = value;
      await profiles.set(value);
    },
    connected() {
      if (signal.aborted) return false;
      const sockets = getRelaySockets();
      return urls.some(url => sockets[url]?.readyState === WebSocket.OPEN);
    },
    close,
  };
}
