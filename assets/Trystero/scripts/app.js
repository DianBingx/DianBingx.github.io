import { inviteUrl, randomName, randomRoom, readInvite, validName } from './room.mjs?v=3';

const $ = selector => document.querySelector(selector);
const roomInput = $('#room-name');
const nickname = $('#nickname');
const password = $('#secret');
const home = $('#home');
const defaultNotice = $('#notice').textContent;
const lobbyTitle = document.title;
const siteUrl = home.href;
const channels = [...document.querySelectorAll('.channels button')];
const community = name => channels.some(button => button.dataset.room === name);
let mode = 'uuid';
let chat = null;
let joining = false;
let privateInvite = false;
let relayMode = false;
let toastTimer;

function toast(message) {
  clearTimeout(toastTimer);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3200);
}

function setInviteMode(value, relay = false) {
  privateInvite = value;
  relayMode = relay && !value && community(roomInput.value);
  $('#public').hidden = value;
  $('#public span').textContent = relayMode ? '加入加密中继' : '加入公开房间';
  if (relayMode) {
    $('#notice').textContent = '这是公开活动室的加密中继邀请。公共节点转发加密文字，选择同一模式的活动室成员可读。';
    return;
  }
  $('#notice').textContent = value
    ? '你收到了一份私人房间邀请。请向邀请人获取密码，再加入房间。'
    : defaultNotice;
}

function setRoomName(invite) {
  roomInput.value = invite?.name ?? randomRoom(mode);
  roomInput.setCustomValidity('');
  $('#generated').hidden = !!invite;
  setInviteMode(!!invite?.isPrivate, !!invite?.relay);
}

function resetInvite() {
  if (location.hash) history.replaceState(null, '', location.pathname);
  setInviteMode(false);
  roomInput.setCustomValidity('');
}

function generateRoom() {
  resetInvite();
  setRoomName();
}

roomInput.addEventListener('input', () => {
  resetInvite();
  $('#generated').hidden = true;
});
$('#refresh').onclick = generateRoom;
document.querySelectorAll('[data-mode]').forEach(button => {
  button.onclick = () => {
    mode = button.dataset.mode;
    for (const item of document.querySelectorAll('[data-mode]')) {
      item.setAttribute('aria-pressed', String(item === button));
    }
    generateRoom();
  };
});

function currentName() {
  const name = roomInput.value.trim();
  roomInput.setCustomValidity(validName(name, 80) ? '' : '请输入有效的房间名称');
  return roomInput.reportValidity() ? name : '';
}

function showMembers(peers = []) {
  $('#count').textContent = peers.length + 1;
  $('#count').classList.toggle('online', peers.length > 0);
  $('#member-list').replaceChildren(...[nickname.textContent, ...peers].map((name, index) => {
    const li = document.createElement('li');
    if (index === 0) li.className = 'mine';
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.textContent = Array.from(name)[0];
    li.append(avatar, index === 0 ? name + '（我）' : name);
    return li;
  }));
}

$('#members').onclick = () => $('#roster').showModal();
document.querySelectorAll('.close').forEach(button => {
  button.onclick = () => button.closest('dialog').close();
});
document.querySelectorAll('[data-profile]').forEach(button => {
  button.onclick = () => {
    $('#name').value = nickname.textContent;
    $('#name').setCustomValidity('');
    $('#profile').showModal();
    $('#name').select();
  };
});
$('#random-name').onclick = () => {
  $('#name').value = randomName();
  $('#name').setCustomValidity('');
};
$('#name').oninput = () => $('#name').setCustomValidity('');
$('#profile-form').onsubmit = async event => {
  event.preventDefault();
  const name = $('#name').value.trim();
  if (!validName(name)) {
    $('#name').setCustomValidity('请输入有效的用户名');
    $('#name').reportValidity();
    return;
  }
  $('#profile').close();
  try {
    await chat?.rename(name);
    nickname.textContent = name;
    showMembers(chat?.members());
  } catch {
    toast('更新用户名失败，请重试');
  }
};

const fullscreen = $('#fullscreen');
fullscreen.hidden = !document.fullscreenEnabled;
fullscreen.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast('当前浏览器不支持全屏');
  }
};
document.addEventListener('fullscreenchange', () => {
  const active = !!document.fullscreenElement;
  fullscreen.title = active ? '退出全屏' : '全屏';
  fullscreen.setAttribute('aria-label', fullscreen.title);
  fullscreen.querySelector('use').setAttribute('href', './images/ui.svg#' + (active ? 'shrink' : 'expand'));
});

function getInvite() {
  const name = currentName();
  return name && inviteUrl(location.href, name, privateInvite, relayMode);
}

async function drawQr(text) {
  const { qrcode } = await import('../vendor/qrcode.js');
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  const canvas = $('#qr');
  const context = canvas.getContext('2d');
  canvas.width = canvas.height = (size + 8) * 6;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.translate(24, 24);
  code.renderTo2dContext(context, 6);
}

async function share(kind) {
  const url = getInvite();
  if (!url) return;
  const embed = kind === 'embed';
  const field = $('#share-text');
  field.rows = embed ? 5 : 3;
  field.value = embed
    ? `<iframe title="闲聊" src="${url.replaceAll('&', '&amp;')}" width="100%" height="760" allow="clipboard-write; fullscreen" style="border:0"></iframe>`
    : url;
  $('#share-title').textContent = embed ? '嵌入聊天室' : kind === 'qr' ? '扫码加入房间' : '邀请链接';
  $('#copy').textContent = embed ? '复制嵌入代码' : '复制邀请链接';
  $('#share-note').textContent = privateInvite ? '邀请中不含密码，请单独分享房间密码。'
    : embed ? '将代码粘贴到网页中，访客即可加入这个公开房间。' : '收到邀请的人可以加入这个公开房间。';
  $('#qr').hidden = true;
  if (kind === 'qr') {
    try {
      await drawQr(url);
      $('#qr').hidden = false;
    } catch {
      $('#share-note').textContent = '生成二维码失败，请复制链接邀请朋友。';
    }
  }
  $('#share').showModal();
}

async function copy(fromDialog) {
  const value = fromDialog ? $('#share-text').value : getInvite();
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    $('#share').close();
    toast(value.startsWith('<') ? '嵌入代码已复制' : privateInvite ? '链接已复制，请单独分享密码' : '邀请链接已复制');
  } catch {
    if (!fromDialog) await share('link');
    $('#share-text').select();
    $('#share-note').textContent = '浏览器未允许自动复制，请手动复制选中的内容。';
  }
}

document.querySelectorAll('[data-share]').forEach(button => { button.onclick = () => copy(false); });
document.querySelectorAll('[data-qr]').forEach(button => { button.onclick = () => share('qr'); });
$('#embed').onclick = () => share('embed');
$('#copy').onclick = () => copy(true);

function showLobby() {
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  chat?.close();
  chat = null;
  $('#chat').hidden = true;
  $('#lobby').hidden = false;
  home.href = siteUrl;
  home.title = '返回 DianBingx 主页';
  document.title = lobbyTitle;
  showMembers();
  const invite = readInvite(location.hash);
  if (invite) setRoomName(invite);
  else setInviteMode(false);
}

function leave() {
  if (history.state?.chat) history.back();
  else showLobby();
}

async function enter(secret = '') {
  const name = currentName();
  if (!name || chat || joining) return;
  const relay = !secret && relayMode && community(name);
  if (!crypto.subtle || (!relay && (!window.RTCPeerConnection || !Promise.withResolvers))) {
    toast('请通过 HTTPS 或 localhost，在新版浏览器中打开聊天室');
    return;
  }
  joining = true;
  try {
    const { startChat } = await import('./chat.js?v=3');
    chat = await startChat({
      name, secret, nickname: nickname.textContent, showMembers, toast, leave,
      community: !secret && community(name), relay,
      onModeChange(next) {
        setInviteMode(false, next);
        history.replaceState({ chat: true }, '', getInvite());
        home.href = location.href;
      },
    });
    roomInput.value = name;
    setInviteMode(!!secret, relay);
    history.pushState({ chat: true }, '', getInvite());
    $('#lobby').hidden = true;
    $('#chat').hidden = false;
    home.href = location.href;
    home.title = '返回大厅';
    document.title = name + ' · 闲聊';
    window.scrollTo(0, 0);
    if (matchMedia('(pointer:fine)').matches) $('#text').focus();
  } catch (error) {
    console.error(error);
    showLobby();
    toast('房间初始化失败，请刷新页面后重试');
  } finally {
    joining = false;
  }
}

function askPassword() {
  if (!currentName()) return;
  password.value = '';
  password.setCustomValidity('');
  $('#password').showModal();
}

$('#join').onsubmit = event => {
  event.preventDefault();
  if (privateInvite) askPassword();
  else enter();
};
$('#private').onclick = askPassword;
password.oninput = () => password.setCustomValidity('');
$('#password-form').onsubmit = event => {
  event.preventDefault();
  if (!password.value.trim()) {
    password.setCustomValidity('密码不能只包含空格');
    password.reportValidity();
    return;
  }
  $('#password').close();
  enter(password.value);
  password.value = '';
};
$('#password').onclose = () => { password.value = ''; };
channels.forEach(button => {
  button.onclick = () => {
    resetInvite();
    setRoomName({ name: button.dataset.room, relay: $('#community-relay').checked });
    enter();
  };
});
$('#leave').onclick = leave;
home.onclick = event => {
  if (chat) {
    event.preventDefault();
    leave();
  }
};
window.addEventListener('popstate', showLobby);
window.addEventListener('pagehide', showLobby);

nickname.textContent = randomName();
showMembers();
if (crypto.randomUUID) {
  setRoomName(readInvite(location.hash));
} else {
  $('#notice').textContent = '请通过 HTTPS 或 localhost 打开页面，并使用支持 WebRTC 的新版浏览器。';
  $('#join').querySelectorAll('button').forEach(button => { button.disabled = true; });
}
