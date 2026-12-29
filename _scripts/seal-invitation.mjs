// Run locally with Node 20+. Paste the output into the indicated array in
// assets/scripts/invitation-hash.mjs. Never put an invitation in the command line.
import { access } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { invitationKey } from '../assets/scripts/invitation-hash.mjs';

const [folder, option] = process.argv.slice(2);
if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(folder ?? '') ||
    (option && option !== '--normalize') || process.argv.length > 4) {
  console.error('node _scripts/seal-invitation.mjs <assets 子目录名> [--normalize]');
  process.exit(1);
}
await access(new URL(`../assets/${folder}/index.html`, import.meta.url));

const input = createInterface({
  input: process.stdin,
  output: new Writable({ write(chunk, encoding, done) { done(); } }),
  terminal: Boolean(process.stdin.isTTY),
});
if (process.stdin.isTTY) process.stderr.write('请输入邀请码（不回显），然后按回车键\n');
const code = await input.question('').finally(() => input.close());
if (!code.trim() || code.length > 128) throw new Error('邀请码不能为空或超过 128 个字符');

const value = option ? code.normalize('NFKC').trim().toLowerCase() : code;
const key = await invitationKey(value, 'encrypt');
const iv = crypto.getRandomValues(new Uint8Array(12));
const payload = new TextEncoder().encode(folder.padEnd(32, ' '));
const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payload);
console.error('将下列密文加入 ' + (option ? 'normalized' : 'exact') + ' 数组');
console.log(`  '${Buffer.concat([iv, Buffer.from(sealed)]).toString('base64')}',`);
