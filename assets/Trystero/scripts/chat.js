import { joinRoom, getRelaySockets } from '../vendor/trystero.js';
import { validName } from './room.mjs';

const $ = selector => document.querySelector(selector);
const stream = $('#conversation');
const messages = $('#messages');
const text = $('#text');
const send = $('#send');
const status = $('#status');
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
// Use the reachable subset of Trystero's public Nostr relays for discovery.
const relayUrls = [
  'wss://relay.dwadziesciajeden.pl',
  'wss://nostr.azzamo.net',
  'wss://relay.mostro.network',
  'wss://relay.fundstr.me',
];

function toBottom() {
  stream.scrollTop = stream.scrollHeight;
  $('#unread').hidden = true;
}

function nearBottom() {
  return stream.scrollHeight - stream.scrollTop - stream.clientHeight < 60;
}

function append(node, mine = false) {
  const follow = mine || nearBottom();
  $('#empty').hidden = true;
  messages.append(node);
  if (messages.childElementCount > 300) messages.firstElementChild.remove();
  if (follow) toBottom();
  else $('#unread').hidden = false;
}

function eventLine(value) {
  const line = document.createElement('p');
  line.className = 'event';
  line.textContent = value;
  append(line);
}

function message(sender, body, mine = false) {
  const row = document.createElement('article');
  row.className = mine ? 'message mine' : 'message';
  const avatar = document.createElement('span');
  avatar.className = 'avatar';
  avatar.textContent = Array.from(sender)[0];
  const content = document.createElement('div');
  const header = document.createElement('header');
  const time = document.createElement('time');
  const now = new Date();
  time.dateTime = now.toISOString();
  time.textContent = clock.format(now);
  header.append(mine ? sender + '（我）' : sender, time);
  const bubble = document.createElement('p');
  bubble.dir = 'auto';
  bubble.textContent = body;
  content.append(header, bubble);
  row.append(avatar, content);
  append(row, mine);
}

export function startChat({ name, secret, nickname, showMembers, toast, leave }) {
  const room = joinRoom({
    appId: 'dianbingx.github.io/trystero',
    identity: 'none',
    relayConfig: { urls: relayUrls },
    password: secret,
    maxReceiveBytes: 32 * 1024,
  }, (secret ? 'private/' : 'public/') + name);
  const controller = new AbortController();
  const { signal } = controller;
  const peers = new Map();
  const members = () => [...peers.values()];
  const profiles = room.makeUserState('nickname', '', {
    maxBytes: 192, validate: value => validName(value),
  });
  const chat = room.makeAction('chat');
  const typing = room.makeAction('typing');
  let sending = false;
  let lastTyping = 0;
  let typingTimer;
  let typingUser;
  let error = '';
  let relaysFailed = false;
  const started = Date.now();

  $('#room-title').textContent = name;
  $('#room-title').title = name;
  $('.room-symbol use').setAttribute('href', './images/ui.svg#' + (secret ? 'lock' : 'unlock'));
  $('#room-type').textContent = secret ? '私人房间' : '公开房间';
  $('#empty').hidden = false;
  $('#empty-title').textContent = '邀请朋友加入';
  $('#empty-note').textContent = secret
    ? '请单独分享密码。如果一直未连接，请核对房间名和密码。'
    : '把链接或二维码发给朋友，连接后就能开始聊天。';
  $('#unread').onclick = toBottom;
  stream.onscroll = () => { if (nearBottom()) $('#unread').hidden = true; };

  function updateSend() {
    send.disabled = sending || !peers.size || !text.value.trim();
    text.placeholder = peers.size ? '输入消息…' : '等待其他人加入后即可发送…';
  }

  function updateStatus() {
    const connected = Object.values(getRelaySockets()).some(socket => socket.readyState === WebSocket.OPEN);
    const unavailable = !connected && (relaysFailed || Date.now() - started > 10000 || !navigator.onLine);
    let state = 'waiting';
    let label = connected ? '等待其他人加入' : '正在连接…';
    if (peers.size) {
      state = 'online';
      label = `已连接 · ${peers.size + 1} 人在线`;
    } else if (unavailable || error) {
      state = 'error';
      label = unavailable ? '无法连接信令服务，正在重试' : error;
    }
    if (status.textContent !== label) {
      status.dataset.state = state;
      status.textContent = label;
    }
  }

  function updateMembers() {
    showMembers(members());
    updateStatus();
    updateSend();
  }

  function clearTyping() {
    clearTimeout(typingTimer);
    typingUser = null;
    $('#typing').textContent = '';
  }

  room.onUserJoin(({ userId }) => {
    error = '';
    const username = profiles.get(userId);
    peers.set(userId, username || '新成员');
    updateMembers();
    eventLine(username ? username + ' 加入了房间' : '新成员加入了房间');
  }, { signal });

  profiles.onChange((value, { userId, removed }) => {
    if (removed || !peers.has(userId)) return;
    peers.set(userId, value);
    showMembers(members());
  }, { signal });

  room.onUserLeave(({ userId }) => {
    const username = peers.get(userId);
    if (!peers.delete(userId)) return;
    if (typingUser === userId) clearTyping();
    updateMembers();
    eventLine(username + ' 离开了房间');
  }, { signal });

  room.onError(({ code }) => {
    if (code === 'relay-failed') relaysFailed = true;
    if (code === 'decrypt-failed' && secret) error = '连接失败，请核对房间密码';
    if (code === 'peer-connect-failed') error = '无法与对方直连，请检查网络';
    updateStatus();
  }, { signal });

  chat.onMessage((body, { userId }) => {
    if (typeof body !== 'string' || body.length > text.maxLength || !body.trim() || !peers.has(userId)) return;
    if (typingUser === userId) clearTyping();
    message(peers.get(userId), body);
  }, { signal });

  typing.onMessage((active, { userId }) => {
    if (active !== true || !peers.has(userId)) return;
    clearTyping();
    typingUser = userId;
    $('#typing').textContent = peers.get(userId) + ' 正在输入…';
    typingTimer = setTimeout(clearTyping, 2500);
  }, { signal });

  function resize() {
    text.style.height = 'auto';
    text.style.height = text.scrollHeight + 'px';
    updateSend();
  }

  text.oninput = () => {
    resize();
    if (peers.size && text.value.trim() && Date.now() - lastTyping > 1000) {
      lastTyping = Date.now();
      typing.send(true).catch(() => {});
    }
  };
  text.onkeydown = event => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!send.disabled) $('#composer').requestSubmit();
  };
  $('#composer').onsubmit = async event => {
    event.preventDefault();
    if (send.disabled) return;
    const draft = text.value;
    const body = draft.trim();
    sending = true;
    updateSend();
    try {
      await chat.send(body, { signal });
      if (signal.aborted) return;
      message(nickname, body, true);
      if (text.value === draft) text.value = '';
      text.focus();
    } catch {
      if (!signal.aborted) toast('消息发送失败，请检查连接后重试');
    } finally {
      sending = false;
      if (!signal.aborted) resize();
    }
  };

  updateMembers();
  const healthCheck = setInterval(updateStatus, 2500);
  room.ready.then(() => profiles.set(nickname)).catch(() => {
    if (signal.aborted) return;
    toast('房间初始化失败，请重新加入');
    leave();
  });

  return {
    members,
    async rename(value) {
      await profiles.set(value);
      nickname = value;
    },
    close() {
      controller.abort();
      clearInterval(healthCheck);
      clearTyping();
      text.oninput = text.onkeydown = stream.onscroll = $('#composer').onsubmit = null;
      text.value = '';
      text.style.height = '';
      messages.replaceChildren();
      $('#unread').hidden = true;
      room.leave().catch(() => toast('连接已中断'));
    },
  };
}
