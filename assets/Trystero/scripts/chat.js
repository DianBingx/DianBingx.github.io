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

function transport(relay) {
  return relay ? import('./relay.js') : import('./direct.js');
}

export async function startChat({
  name, secret, nickname, showMembers, toast, leave, community, relay, onModeChange,
}) {
  const peers = new Map();
  const members = () => [...peers.values()];
  let session;
  let closed = false;
  let switching = false;
  let sending = false;
  let lastTyping = 0;
  let typingTimer;
  let typingUser;
  let started;
  let dialed;
  let retried = false;
  let error = '';

  $('#room-title').textContent = name;
  $('#room-title').title = name;
  $('.room-symbol use').setAttribute('href', './images/ui.svg#' + (secret ? 'lock' : 'unlock'));
  $('#empty').hidden = false;
  $('#empty-title').textContent = '邀请朋友加入';
  $('#unread').onclick = toBottom;
  stream.onscroll = () => { if (nearBottom()) $('#unread').hidden = true; };

  function updateSend() {
    send.disabled = sending || !peers.size || !text.value.trim();
    text.placeholder = peers.size ? '输入消息…' : '等待其他人加入后即可发送…';
  }

  function updateStatus() {
    const connected = session?.connected();
    const elapsed = Date.now() - started;
    const unavailable = !connected && (elapsed > 10000 || !navigator.onLine || error === 'relay-failed');
    const failed = ['peer-connect-failed', 'peer-error', 'handshake-failed'].includes(error);
    let state = 'waiting';
    let label = connected ? '等待其他人加入' : '正在连接…';
    if (relay && peers.size && !connected) {
      state = 'error';
      label = '中继连接中断，正在重试';
    } else if (peers.size) {
      state = 'online';
      label = `已连接 · ${peers.size + 1} 人在线`;
    } else if (unavailable || failed || error === 'decrypt-failed') {
      state = 'error';
      if (unavailable) label = '无法连接中继节点，正在重试';
      else if (error === 'decrypt-failed') label = '连接失败，请核对房间密码';
      else label = '已发现成员，直连失败';
    } else if (dialed) {
      label = '已发现成员，正在直连…';
    }
    if (status.textContent !== label) {
      status.dataset.state = state;
      status.textContent = label;
    }
    $('#network-panel').hidden = peers.size > 0 || (!community && state !== 'error' && elapsed < 12000);
    $('#switch-mode').hidden = !community;
    $('#retry').disabled = $('#switch-mode').disabled = switching;
    $('#switch-mode').textContent = relay ? '切换到直连' : '切换到加密中继';
    $('#network-help').textContent = community
      ? relay ? '请让对方也选择加密中继，或分享当前邀请链接。' : '移动网络无法直连时，双方可切换到加密中继。'
      : '请核对房间名称，或尝试连接同一个 Wi-Fi。';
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

  function open({ connect }) {
    started = Date.now();
    error = '';
    dialed = false;
    $('#room-type').textContent = relay ? '加密中继' : secret ? '私人房间' : '公开房间';
    $('#empty-note').textContent = relay
      ? '公共节点转发加密文字，选择中继的活动室成员均可收到。'
      : secret ? '请单独分享密码。如果一直未连接，请核对房间名和密码。'
      : '把链接或二维码发给朋友，连接后就能开始聊天。';
    session = connect({
      name, secret, nickname, urls: relayUrls,
      onDial() {
        dialed = true;
        updateStatus();
      },
      onMember(id, username) {
        const joined = !peers.has(id);
        peers.set(id, username);
        error = '';
        updateMembers();
        if (joined) eventLine(username + ' 加入了房间');
      },
      onLeave(id) {
        const username = peers.get(id);
        if (!peers.delete(id)) return;
        if (typingUser === id) clearTyping();
        if (!peers.size) {
          dialed = false;
          retried = false;
          started = Date.now();
        }
        updateMembers();
        eventLine(username + ' 离开了房间');
      },
      onMessage(id, body) {
        if (typingUser === id) clearTyping();
        message(peers.get(id), body);
      },
      onTyping(id) {
        clearTyping();
        typingUser = id;
        $('#typing').textContent = peers.get(id) + ' 正在输入…';
        typingTimer = setTimeout(clearTyping, 2500);
      },
      onFailure(code) {
        if (code === 'init-failed') {
          toast('房间初始化失败，请重新加入');
          leave();
          return;
        }
        error = code;
        updateStatus();
      },
    });
    updateMembers();
  }

  async function reconnect(nextMode) {
    if (closed || switching || peers.size || sending) return;
    switching = true;
    updateStatus();
    try {
      const module = await transport(nextMode);
      if (closed || peers.size || sending) return;
      session.close();
      if (relay !== nextMode) {
        relay = nextMode;
        onModeChange(relay);
        if (messages.childElementCount) eventLine(relay ? '已切换到加密中继' : '已切换到直连');
      }
      open(module);
    } catch {
      toast('连接失败，请重试');
    } finally {
      switching = false;
      if (!closed) updateStatus();
    }
  }

  open(await transport(relay));
  $('#retry').onclick = () => reconnect(relay);
  $('#switch-mode').onclick = () => {
    if (community) reconnect(!relay);
  };
  const healthCheck = setInterval(() => {
    updateStatus();
    // Reannounce once after a missed discovery window. Never interrupt an ICE negotiation.
    if (!relay && !retried && !dialed && !peers.size && !error && session.connected() && Date.now() - started >= 12000) {
      retried = true;
      reconnect(false);
    }
  }, 1500);

  function resize() {
    text.style.height = 'auto';
    text.style.height = text.scrollHeight + 'px';
    updateSend();
  }

  text.oninput = () => {
    resize();
    if (peers.size && text.value.trim() && Date.now() - lastTyping > 1000) {
      lastTyping = Date.now();
      session.typing().catch(() => {});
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
      await session.send(body);
      if (closed) return;
      message(nickname, body, true);
      if (text.value === draft) text.value = '';
      text.focus();
    } catch {
      if (!closed) toast(relay ? '未收到对方回执，请确认连接' : '消息发送失败，请检查连接后重试');
    } finally {
      sending = false;
      if (!closed) resize();
    }
  };

  return {
    members,
    async rename(value) {
      await session.rename(value);
      nickname = value;
    },
    close() {
      closed = true;
      $('#retry').onclick = $('#switch-mode').onclick = null;
      clearInterval(healthCheck);
      clearTyping();
      text.oninput = text.onkeydown = stream.onscroll = $('#composer').onsubmit = null;
      text.value = '';
      text.style.height = '';
      messages.replaceChildren();
      $('#unread').hidden = true;
      session.close();
    },
  };
}
