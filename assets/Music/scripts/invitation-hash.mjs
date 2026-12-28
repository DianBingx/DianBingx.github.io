// Local navigation check only: a public static page is not access-controlled.

export const invitationRoutes = [
  { digest: '6eb00b4b2614a144d41ccdf709017a675953fae2df6cfd6b397bd9e4d8708461', path: '../index.html' },
  { digest: '5c412a262086b9701cda06302f6667f9265b1807d0368fcec6cc03bf64fc250b', path: '../../Game/index.html' },
  { digest: 'ea93d6a262ecb87a9fa4d09edbd7654c046597936a8e235fc3949eb01775ff99', path: '../../Tools/index.html' },
  {
    digest: '28b7f3f12638a9eba737e5f21147c5445123ca71db3d6b312b670645269a95c1',
    normalizedDigest: 'ea803dd61c71859a99abd12754b7845b68d0c2e6b032229d402ba60fc2a65eba',
    path: '../../Trystero/index.html',
  },
];

export async function digestInvitation(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function resolveInvitation(value) {
  const digest = await digestInvitation(value);
  const exact = invitationRoutes.find(entry => entry.digest === digest);
  if (exact) return exact;

  // Only routes with a normalized digest accept mobile keyboard and paste variations.
  const normalized = value.normalize('NFKC').trim().toLowerCase();
  const normalizedDigest = normalized === value ? digest : await digestInvitation(normalized);
  return invitationRoutes.find(entry => entry.normalizedDigest === normalizedDigest);
}
