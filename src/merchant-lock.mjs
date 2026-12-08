import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const defaultPath = fileURLToPath(new URL('../.local/merchant-browser.sqlite', import.meta.url));

export async function withMerchantBrowser(operation, lockPath = defaultPath) {
  await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 });
  const lock = new DatabaseSync(lockPath, { timeout: 0 });
  try {
    try {
      lock.exec('BEGIN IMMEDIATE');
    } catch (error) {
      if (![5, 6].includes(error.errcode)) throw error;
      const busy = new Error('同一项目已有商家浏览器任务在运行，等当前任务结束后查询原任务。', { cause: error });
      busy.code = 'MERCHANT_BROWSER_BUSY';
      throw busy;
    }
    return await operation();
  } finally {
    lock.close();
  }
}
