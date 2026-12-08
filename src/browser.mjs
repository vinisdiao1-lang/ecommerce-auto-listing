import { egoExecutable, chromeExecutable } from './native-tools.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { draftUrl, loginUrl, readDraftRow, searchPlaceholder, shopOrigin } from './doudian-draft.mjs';
import { withMerchantBrowser } from './merchant-lock.mjs';

export const localDir = fileURLToPath(new URL('../.local/', import.meta.url));
const profile = join(localDir, 'chrome');


async function runningEndpoint(profileDir) {
  try {
    const [port, browserPath] = (await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/);
    if (!/^\d{1,5}$/.test(port) || !/^\/devtools\/browser\/[\w-]+$/.test(browserPath)) return;
    const origin = `http://127.0.0.1:${port}`;
    const response = await fetch(`${origin}/json/version`, { signal: AbortSignal.timeout(1000) });
    if (response.ok && new URL((await response.json()).webSocketDebuggerUrl).pathname === browserPath) {
      return `ws://127.0.0.1:${port}${browserPath}`;
    }
  } catch {
    // Chrome may still be starting, or DevToolsActivePort may be left from a closed window.
  }
}

export async function openChrome(profileDir = profile) {
  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  let endpoint = await runningEndpoint(profileDir);
  if (endpoint) return endpoint;

  const process = spawn(chromeExecutable || chromium.executablePath(), [
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    'about:blank',
  ], { detached: true, stdio: 'ignore' });
  let startupError;
  process.once('error', (error) => { startupError = error; });
  process.unref();

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (startupError) throw startupError;
    endpoint = await runningEndpoint(profileDir);
    if (endpoint) return endpoint;
    await delay(250);
  }
  throw new Error('未能连接独立 Chrome。检查浏览器窗口和项目的 .local/chrome 配置目录。');
}

export async function withChrome(endpoint, operation) {
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 10_000 });
  try {
    return await operation(browser.contexts()[0]);
  } finally {
    await browser.close();
  }
}

async function openShop(context, drafts, productId) {
  const pages = context.pages();
  const existing = pages.find((page) => page.url().startsWith(`${shopOrigin}/`));
  const page = existing ?? await context.newPage();
  if (drafts || !existing) {
    const response = await page.goto(drafts ? draftUrl : loginUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 25_000,
    });
    if (response && !response.ok()) throw new Error(`抖店返回 HTTP ${response.status()}`);
  }
  await page.bringToFront();
  if (!drafts) {
    console.log(`已打开抖店 · ${await page.title()}`);
    return;
  }

  const current = new URL(page.url());
  if (current.pathname.startsWith('/login')) throw new Error('抖店要求登录，请在这一独立 Chrome 窗口人工处理。');
  if (current.origin !== shopOrigin || current.pathname !== new URL(draftUrl).pathname) {
    throw new Error('页面跳转到预期的草稿箱以外，请检查登录、风控提示或页面改版。');
  }
  const search = page.getByPlaceholder(searchPlaceholder, { exact: true });
  const query = page.getByRole('button', { name: '查询', exact: true });
  try {
    await search.waitFor({ state: 'visible', timeout: 10_000 });
    await query.waitFor({ state: 'visible', timeout: 3_000 });
  } catch {
    if (new URL(page.url()).pathname.startsWith('/login')) {
      throw new Error('抖店要求登录，请在这一独立 Chrome 窗口人工处理。');
    }
    throw new Error('草稿箱的查询控件未出现，请人工检查页面状态。');
  }
  if (productId) {
    await search.fill(productId);
    await query.click();
    const row = await page.waitForFunction(readDraftRow, productId, { timeout: 12_000 });
    console.log(JSON.stringify(await row.jsonValue(), null, 2));
  } else {
    console.log('抖店草稿箱已打开，已验证查询控件。');
  }
}

function runEgoDraft(space, pageLabel, productId, shop) {
  if (!/^[1-9]\d*$/.test(space ?? '') || !/^p[1-9]\d*$/.test(pageLabel ?? '') || !productId) {
    throw new Error('用法：npm run browser -- ego-draft <已授权空间ID> <页面标签> <草稿商品ID>');
  }
  const locator = 'loc=css:input[placeholder="' + searchPlaceholder + '"]';
  const script = `
    const task = await taskSpace(${JSON.stringify(Number(space))});
    const page = task.page(${JSON.stringify(pageLabel)});
    await page.goto(${JSON.stringify(draftUrl)}, { timeout: 15000 });
    const locator = ${JSON.stringify(locator)};
    const productId = ${JSON.stringify(productId)};
    const shop = ${JSON.stringify(shop ?? null)};
    const readDraftRow = ${readDraftRow.toString()};
    await page.waitForSelector(locator, { state: 'visible', timeout: 10000 });
    if (shop) await page.waitForFunction(shop => [...document.querySelectorAll('body *')].some(node =>
      !node.childElementCount && node.textContent.trim() === shop && node.getClientRects().length
      && !node.closest('tbody')), shop, { timeout: 10000 })
      .catch(() => { throw new Error('未核实目标店铺。'); });
    await page.fill(locator, productId);
    await page.click('loc=role:button[name="查询"]', { label: '按商品 ID 查询草稿' });
    await page.waitForFunction(readDraftRow, productId, { timeout: 12000 });
    console.log('DRAFT_READBACK ' + JSON.stringify(await page.evaluate(readDraftRow, productId)));
  `;
  const result = spawnSync(egoExecutable, ['nodejs'], { input: script, encoding: 'utf8', timeout: 45_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || '未能回读抖店草稿。');
  const output = `${result.stdout}\n${result.stderr}`;
  const prefix = 'DRAFT_READBACK ';
  const line = output.split('\n').find((entry) => entry.startsWith(prefix));
  if (!line) throw new Error(output.trim() || 'ego-browser 未返回草稿查询结果。');
  const draft = JSON.parse(line.slice(prefix.length));
  if (draft?.productId !== productId || draft.state !== '待提交') {
    throw new Error('回读结果未确认目标商品为待提交草稿。');
  }
  return draft;
}

export function lookupEgoDraft({ space, pageLabel, productId, shop }) {
  if (!/^\d{1,32}$/.test(productId ?? '')) throw new Error('草稿商品 ID 必须是纯数字。');
  return withMerchantBrowser(() => runEgoDraft(space, pageLabel, productId, shop));
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const productId = command === 'ego-draft' ? args[2] : command === 'drafts' ? args[0] : undefined;
  if (productId !== undefined && !/^\d{1,32}$/.test(productId)) throw new Error('草稿商品 ID 必须是纯数字。');
  if (command === 'open' || command === 'drafts') {
    await withMerchantBrowser(async () =>
      withChrome(await openChrome(), (context) => openShop(context, command === 'drafts', productId)));
  } else if (command === 'ego-draft') {
    console.log(JSON.stringify(await lookupEgoDraft({ space: args[0], pageLabel: args[1], productId }), null, 2));
  } else if (command === 'status') {
    const endpoint = await runningEndpoint(profile);
    if (!endpoint) throw new Error('独立 Chrome 尚未启动，请运行 npm run browser -- open');
    await withChrome(endpoint, async (context) => {
      for (const page of context.pages()) {
        const { origin, pathname } = new URL(page.url());
        if (origin === shopOrigin) console.log(`${origin}${pathname}`);
      }
    });
  } else {
    throw new Error('用法：npm run browser -- open|drafts [草稿商品ID]|status|ego-draft');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
