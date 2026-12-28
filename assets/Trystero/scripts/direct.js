import { joinRoom, getRelaySockets } from '../vendor/trystero.js';
import { validName } from './room.mjs';

export function connect({
  name, secret, nickname, urls, onMember, onLeave, onMessage, onTyping, onFailure, onDial,
}) {
  const controller = new AbortController();
  const { signal } = controller;
  const members = new Set();
  let room, profiles, messages, typing;

  // Trystero constructs a connection when it discovers a peer, before user join.
  function PeerConnection(config) {
    const connection = new RTCPeerConnection(config);
    if (!signal.aborted) onDial();
    return connection;
  }

  function close() {
    if (signal.aborted) return;
    controller.abort();
    members.clear();
    return room?.leave().catch(() => {});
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

    room.onUserJoin(({ userId }) => {
      members.add(userId);
      onMember(userId, profiles.get(userId) || '新成员');
    }, { signal });
    profiles.onChange((value, { userId, removed }) => {
      if (!removed && members.has(userId)) onMember(userId, value);
    }, { signal });
    room.onUserLeave(({ userId }) => {
      if (members.delete(userId)) onLeave(userId);
    }, { signal });
    room.onError(({ code }) => onFailure(code), { signal });
    messages.onMessage((body, { userId }) => {
      if (members.has(userId) && typeof body === 'string' && body.length <= 4000 && body.trim()) {
        onMessage(userId, body);
      }
    }, { signal });
    typing.onMessage((active, { userId }) => {
      if (active === true && members.has(userId)) onTyping(userId);
    }, { signal });
    room.ready.then(() => {
      if (!signal.aborted) return profiles.set(nickname);
    }).catch(initFailed);
  } catch {
    queueMicrotask(initFailed);
  }

  return {
    async send(body) {
      signal.throwIfAborted();
      if (!members.size) throw new Error('No connected peers');
      await messages.send(body, { signal });
    },
    async typing() {
      if (members.size) await typing.send(true, { signal });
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
