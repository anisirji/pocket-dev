import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeAccounts, accountChoices, accountDir } from '../src/chat/claude-accounts.js';

test('Claude accounts come from the switcher list and from login folders, Default stays untouched', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-dev-accounts-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  assert.deepEqual(accountChoices(home), [], 'one account: no Account setting');
  assert.equal(accountDir('default', home), null);
  const root = path.join(home, '.claude-profiles');
  const work = path.join(root, 'w1');
  const lost = path.join(root, 'lost');
  const gone = path.join(root, 'gone');
  for (const d of [work, lost, gone]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, '.claude.json'), '{}'); }
  fs.writeFileSync(path.join(root, 'accounts.json'), JSON.stringify({ version: 1, removed: [gone], profiles: [
    { id: 'default', name: 'Default', directory: path.join(home, '.claude') },
    { id: 'w1', name: 'Work', directory: work, email: 'w@x.test' },
  ] }));
  assert.deepEqual(claudeAccounts(home).map((a) => a.label), ['Work', 'lost'], 'removed accounts stay hidden, unlisted logins are found');
  const choices = accountChoices(home);
  assert.deepEqual(choices.map((c) => c.value), ['default', 'w1', 'lost']);
  assert.ok(choices.every((c) => !('dir' in c)), 'folders are not sent to the browser');
  assert.equal(accountDir('w1', home), work);
  assert.equal(accountDir('gone-account', home), null, 'an unknown account falls back to Default');
});

import { addAccount, accountStatus, nextAccount, markLimited, signIn } from '../src/chat/claude-accounts.js';

const fakeClaude = (signedIn) => (bin, args, opts, cb) => {
  const dir = opts.env.CLAUDE_CONFIG_DIR ?? 'default';
  const ok = signedIn.includes(path.basename(dir));
  cb(ok ? null : Object.assign(new Error('x'), { code: 1 }), JSON.stringify({ loggedIn: ok, email: ok ? 'a@b.test' : undefined }));
  return { stdin: { end() {} } };
};

test('adding an account writes the switcher list and a signed-in check reads Claude status', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-dev-accounts2-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const a = addAccount('Work', home);
  const list = JSON.parse(fs.readFileSync(path.join(home, '.claude-profiles', 'accounts.json'), 'utf8'));
  assert.equal(list.profiles[0].name, 'Work');
  assert.equal(list.profiles[0].directory, a.dir);
  assert.throws(() => addAccount('work', home), /already exists/);
  assert.throws(() => addAccount('  ', home), /Enter an account name/);
  assert.deepEqual(claudeAccounts(home).map((x) => x.label), ['Work']);
  const run = fakeClaude([path.basename(a.dir)]);
  assert.equal((await accountStatus('claude', a.value, { home, run })).loggedIn, true);
  assert.equal((await accountStatus('claude', 'default', { home, run })).loggedIn, false);
});

test('a chat moves to the next signed-in account that is not at its limit', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-dev-accounts3-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const one = addAccount('One', home); const two = addAccount('Two', home);
  const real = (await import('node:child_process')).execFile;
  const cp = await import('node:child_process');
  // nextAccount uses the real runner, so point it at a script that answers like Claude.
  // Windows cannot start a shell script, so there the stand-in is a Node script, which the runner starts through Node.
  const script = path.join(home, process.platform === 'win32' ? 'claude.mjs' : 'claude');
  if (process.platform === 'win32') {
    fs.writeFileSync(script, `const yes = (process.env.CLAUDE_CONFIG_DIR ?? '').endsWith(${JSON.stringify(path.basename(two.dir))});\nconsole.log(JSON.stringify({ loggedIn: yes }));\nprocess.exitCode = yes ? 0 : 1;\n`);
  } else {
    fs.writeFileSync(script, `#!/bin/sh\ncase "$CLAUDE_CONFIG_DIR" in *${path.basename(two.dir)}) echo '{"loggedIn":true}';; *) echo '{"loggedIn":false}'; exit 1;; esac\n`, { mode: 0o755 });
  }
  const next = await nextAccount(script, 'default', { home });
  assert.equal(next?.value, two.value, 'skips the signed-out account');
  markLimited(two.value, Date.now() + 60000);
  assert.equal(await nextAccount(script, 'default', { home }), null, 'skips an account at its limit');
  assert.ok(real === cp.execFile && one);
});
