const colors = 'Misty Coral Golden Sunny Silver Emerald Happy Sleepy Gentle Quiet Swift Tiny Bright Lucky Brave Cosmic Velvet Electric Wandering Blue Indigo Clever Curious Mellow'.split(' ');
const animals = 'Pelican Fox Panda Dolphin Koala Cat Owl Sparrow Rabbit Puffin Turtle Tiger Otter Gecko Robin Seal Penguin Crane Falcon Whale Badger Wombat Lark Deer'.split(' ');

function pick(words) {
  return words[crypto.getRandomValues(new Uint32Array(1))[0] % words.length];
}

export const randomName = () => `${pick(colors)} ${pick(animals)}`;

export function randomRoom(mode) {
  if (mode === 'uuid') return crypto.randomUUID();
  const [a, b] = crypto.getRandomValues(new Uint16Array(2));
  return `${randomName()} ${randomName()} ${a} ${b}`.toLowerCase().replaceAll(' ', '-');
}

export function validName(value, limit = 24) {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0 &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
}

export function readInvite(hash) {
  const params = new URLSearchParams(hash.slice(1));
  const name = params.get('room');
  if (!validName(name, 80)) return null;
  return { name: name.trim(), isPrivate: params.get('private') === '1', relay: params.get('relay') === '1' };
}

export function inviteUrl(base, name, isPrivate, relay = false) {
  const url = new URL(base);
  const params = new URLSearchParams({ room: name });
  if (isPrivate) params.set('private', '1');
  if (relay && !isPrivate) params.set('relay', '1');
  url.search = relay && !isPrivate ? '?v=3' : '';
  url.hash = params.toString();
  return url.href;
}
