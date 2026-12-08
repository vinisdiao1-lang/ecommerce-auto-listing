import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { withMerchantBrowser } from '../src/merchant-lock.mjs';

const exec = promisify(execFile);
const module = new URL('../src/merchant-lock.mjs', import.meta.url).href;

test('merchant operations exclude another process and release the lock after a failed operation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'listing-merchant-lock-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const database = join(dir, 'mutex.sqlite');
  const probe = `import { withMerchantBrowser } from ${JSON.stringify(module)};
    try { await withMerchantBrowser(() => console.log('acquired'), process.argv[1]); }
    catch (error) { console.log(error.code); }`;
  const child = () => exec(process.execPath, ['--input-type=module', '-e', probe, database]);
  await assert.rejects(withMerchantBrowser(async () => {
    assert.equal((await child()).stdout.trim(), 'MERCHANT_BROWSER_BUSY');
    throw new Error('interrupted');
  }, database), /interrupted/);
  assert.equal((await child()).stdout.trim(), 'acquired');
});
