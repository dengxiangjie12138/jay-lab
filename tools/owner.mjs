// Run locally in an interactive terminal only. No credentials in shell history.
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { makeOwner } from '../lib/auth.js';
import '../site/assets/key.js';

if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('请在本机交互终端运行。');
const quiet = new Writable({ write(_chunk, _encoding, done) { done(); } });
const rl = createInterface({ input: process.stdin, output: quiet, terminal: true });
const ask = async label => {
  process.stdout.write(label);
  const value = await rl.question('');
  process.stdout.write('\n');
  return value;
};
try {
  const username = (await ask('站长账号（不回显） ')).trim();
  const password = await ask('新密码（不回显） ');
  if (!username || username.length > 100 || !password || password !== await ask('再输入一次密码 ')) {
    throw new Error('输入无效或密码不一致。');
  }
  const [account, salt, verifier] = await makeOwner(username, await globalThis.deriveAdminKey(password));
  console.log('请仅在目标 D1 的 Console 执行以下 SQL，会替换唯一的站长账号并使所有旧会话失效。请勿公开此输出。');
  console.log(`INSERT INTO admin_owner (id,account,salt,verifier)
VALUES (1,'${account}','${salt}','${verifier}')
ON CONFLICT(id) DO UPDATE SET account=excluded.account,salt=excluded.salt,verifier=excluded.verifier;`);
} finally {
  rl.close();
}
