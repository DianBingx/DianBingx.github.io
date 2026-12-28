// Bundle third-party code only. The site and its own modules stay build-free.
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

const license = name => readFile(`node_modules/${name}/LICENSE`, 'utf8');
const trystero = await license('trystero');
const noble = await license('@noble/secp256k1');
const qr = trystero.replace('2021 Dan Motzenbecker', '2009 Kazuhiko Arase');
const relayNotices = await Promise.all(
  ['nostr-tools', '@noble/ciphers', '@noble/curves', '@noble/hashes', '@scure/base']
    .map(async name => name + '\n' + (await license(name)).trimEnd()),
);

async function bundle(name, contents, notice) {
  await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true, minify: true, format: 'esm', target: 'es2022',
    outfile: `vendor/${name}.js`,
    banner: { js: '/*! See ./LICENSES.txt for third-party licenses. */' },
  });
  return notice.trim();
}

const notices = await Promise.all([
  bundle('trystero', "export {joinRoom, getRelaySockets} from 'trystero'",
    `trystero, @trystero-p2p/core, @trystero-p2p/nostr\n${trystero}\n@noble/secp256k1\n${noble}`),
  bundle('qrcode', "export {qrcode} from 'qrcode-generator'",
    `qrcode-generator\n${qr}`),
  bundle('nostr', `export { SimplePool } from 'nostr-tools/pool';
    export { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent } from 'nostr-tools/pure';
    export { v2 as nip44 } from 'nostr-tools/nip44';`, relayNotices.join('\n\n')),
]);
await writeFile('vendor/LICENSES.txt', notices.join('\n\n') + '\n');
