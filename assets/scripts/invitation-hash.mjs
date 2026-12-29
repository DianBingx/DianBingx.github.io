// Static landing page only. Each entry is a random 12-byte IV followed by
// an authenticated, fixed-width directory name. See _scripts/seal-invitation.mjs.
const bytes = value => Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
const salt = bytes('E+IpFQ50B1/y1P7GMfWGvg==');
const exact = [
  'AUlNS5EzWDZ9mnW5y9OpiKp1SRrmcBq6A6FM9YLi5M32jIR4c7Ajy3ErR6ILdOGkrJGiPXytzwuJBFVu',
  'eQ4GI0nht6q3pOX6lc0OyuqUhxdYK8z00vW7hO+FD8PNtY4SUxmEc99IcYl93B33cIU4LiqQHNZOps6f',
  'X7vn03Yx2RhvEh27ywKHXMRJkihAhkcePhGu42p4xWCgbQvFUFHmeeWSBwDJcHXu7T6IkCI6GcjrfM8+',
  'EHTYoVSpCn09W3TGHUdR95L7m5uno2cFg2O3uHmm9YMMzkHchoMSot/z5G5Fr9fwh1HSrDpy/jOnSDNi',
].map(bytes);
const normalized = [
  'RI6R3p/uBWFrgwBMoT3qY+ksu6cZO9Kk8prO9NUKtIFMbUCMuyjxL2i2jPRq9uxzEa4hkFmFCZVrGZ8e',
].map(bytes);

export async function invitationKey(value, usage = 'decrypt') {
  const { subtle } = globalThis.crypto;
  // Pre-hashing preserves existing invitations without storing the old digests.
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(value));
  const material = await subtle.importKey('raw', digest, 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    material, { name: 'AES-GCM', length: 256 }, false, [usage],
  );
}

async function findRoute(key, entries) {
  for (const entry of entries) {
    const iv = entry.subarray(0, 12);
    try {
      const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, entry.subarray(12));
      const folder = new TextDecoder().decode(plaintext).trimEnd();
      if (/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(folder)) {
        return { path: `../${folder}/index.html` };
      }
    } catch (error) {
      // A non-matching invitation fails authentication for this entry.
      if (error.name !== 'OperationError') throw error;
    }
  }
}

export async function resolveInvitation(value) {
  if (!value.trim()) return;
  const key = await invitationKey(value);
  const route = await findRoute(key, exact);
  if (route) return route;

  // Only explicitly opted-in entries accept case and whitespace variations.
  const folded = value.normalize('NFKC').trim().toLowerCase();
  return findRoute(folded === value ? key : await invitationKey(folded), normalized);
}
