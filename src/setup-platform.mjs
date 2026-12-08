import { egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { draftUrl, shopOrigin } from './doudian-draft.mjs';
import { withMerchantBrowser } from './merchant-lock.mjs';

const directory = fileURLToPath(new URL('../.local/', import.meta.url));
const settingsFile = join(directory, 'dashboard-platforms.json');
const prefix = 'ECOMMERCE_BIND ';
const platforms = {
  doudian: { id: 'doudian', name: '抖店草稿自动化', origin: shopOrigin, inspect: draftUrl, route: '/ffa/g/draft' },
  ktt: { id: 'ktt', name: '快团团商品库自动化', origin: 'https://ktt.pinduoduo.com', inspect: 'https://ktt.pinduoduo.com/mall', route: '/mall' },
  yxlz: {
    id: 'yxlz',
    name: '优享丽州后台管理系统',
    origin: 'https://admin.yxlz.com.cn',
    inspect: 'https://admin.yxlz.com.cn/zhyk/index.php?r=admin/welcome#!/',
    route: null,
  },
};

// This function is serialized into the installed ego-browser runtime.
async function merchantPage({ target, shop, operation }) {
  function acquire(entry) {
    if (entry.ownership === 'agentDelegatedToUser') return takeOverTaskSpace(entry.id);
    if (entry.ownership === 'user') return claimTaskSpace(entry.id);
    return taskSpace(entry.id);
  }
  async function resolveTask() {
    const spaces = await listTaskSpaces();
    const named = spaces.find((entry) => entry.name === target.name);
    if (named) return acquire(named);
    for (const entry of spaces) {
      const candidate = await acquire(entry);
      const matched = (await candidate.tabs()).some((tab) => {
        try { return new URL(tab.url).origin === target.origin; } catch { return false; }
      });
      if (matched) return candidate;
      await candidate.handOff();
    }
    return taskSpace(target.name);
  }
  const task = await resolveTask();
  const tabs = await task.tabs();
  const candidates = tabs.filter((tab) => {
    try { return new URL(tab.url).origin === target.origin; } catch { return false; }
  });
  const tab = candidates.find(({ active }) => active) ?? candidates[0] ?? tabs[0];
  const page = tab.label ? task.page(tab.label) : await task.adopt(tab.page);

  if (operation === 'open') {
    if (!candidates.length) await page.goto(target.inspect, { timeout: 15_000 });
    await task.handOff();
    return { opened: true };
  }
  const current = new URL(await page.url());
  if (current.origin !== target.origin || /\/(?:login|signin)(?:\/|$)/.test(current.pathname)) {
    await task.handOff();
    return { ready: false, reason: '未确认登录。请在已打开的店铺标签页完成登录和验证后重试。' };
  }
  if (/^\/groups\/create|^\/goods\/add|^\/ffa\/g\/create/.test(current.pathname)) {
    await task.handOff();
    return { ready: false, reason: '当前标签页有编辑表单。请先处理表单，再手动进入商品列表并重试。' };
  }
  if (target.route && current.pathname !== target.route) await page.goto(target.inspect, { timeout: 15_000 });
  function status({ target, shop }) {
    const visible = (item) => item.getClientRects().length && getComputedStyle(item).visibility === 'visible';
    const leaf = [...document.querySelectorAll('body *')].filter((item) => !item.childElementCount && visible(item));
    if (location.origin !== target.origin || /\/(?:login|signin)(?:\/|$)/.test(location.pathname)
      || leaf.some((item) => /请用本人账号扫码进行手机号授权|请完成安全验证|请输入验证码|滑动滑块|登录状态已失效/.test(item.innerText))) return 'manual';
    if (target.id === 'yxlz') {
      const frameTexts = [...document.querySelectorAll('iframe')].map((frame) => {
        try { return frame.contentDocument?.body?.innerText || ''; } catch { return ''; }
      });
      const welcome = frameTexts.some((text) => text.includes('欢迎使用优享丽州后台管理系统'));
      const merchant = frameTexts.some((text) => text.split('\n').map((line) => line.trim()).includes(shop));
      return welcome && merchant ? 'verified' : '';
    }
    if (location.pathname !== target.route) return '';
    if (!leaf.some((item) => item.innerText?.trim() === shop && !item.closest('tbody'))) return '';
    if (target.route === '/mall' && !leaf.some((item) => item.innerText?.trim() === '扫码进店')) return '';
    return 'verified';
  }
  const args = { target, shop };
  for (let i = 0; i < 20; i++) {
    const state = await page.evaluate(status, args);
    if (state === 'verified') return { ready: true, space: String(task.spaceId), page: page.label };
    if (state === 'manual') break;
    await page.waitForTimeout(500);
  }
  await task.handOff();
  return { ready: false, reason: '未核实目标商家。请检查登录、验证状态和后台显示的商家全名。' };
}

function ego(input) {
  const code = `${merchantPage.toString()}
const result = await merchantPage(${JSON.stringify(input)});
console.log(${JSON.stringify(prefix)} + JSON.stringify(result));`;
  return new Promise((resolve, reject) => {
    const process = execFile(egoExecutable, ['nodejs'], { timeout: 45_000, maxBuffer: 200_000 }, (error, stdout, stderr) => {
      const output = `${stdout}\n${stderr}`.split('\n').find((line) => line.startsWith(prefix));
      if (error || !output) return reject(new Error('无法连接 ego(lite) 店铺窗口。请先完成客户端首次设置，并确认窗口可用。'));
      try { resolve(JSON.parse(output.slice(prefix.length))); } catch (cause) { reject(cause); }
    });
    process.stdin.on('error', () => {});
    process.stdin.end(code);
  });
}

const terminal = createInterface({ input: process.stdin, output: process.stdout });
const argv = process.argv.slice(2);
try {
  const selection = (argv[0] ?? (await terminal.question('请选择平台，1 抖店，2 快团团，3 优享丽州后台。请输入数字：'))).trim();
  const platform = { 1: 'doudian', 2: 'ktt', 3: 'yxlz', doudian: 'doudian', ktt: 'ktt', yxlz: 'yxlz' }[selection];
  const target = platforms[platform];
  if (!target) throw new Error('请选择 1、2 或 3。');
  const shop = (argv[1] ?? (await terminal.question('请输入后台显示的店铺全名：'))).trim();
  if (!shop || shop.length > 100) throw new Error('店铺全名不能为空，最多 100 个字符。');
  await withMerchantBrowser(() => ego({ target, shop, operation: 'open' }));
  if (!argv.includes('--no-wait')) {
    await terminal.question('请在 ego(lite) 中登录正确的店铺并完成验证。完成后回到这里按回车：');
  }
  await withMerchantBrowser(async () => {
    const result = await ego({ target, shop, operation: 'verify' });
    if (!result.ready) throw new Error(result.reason);
    let config;
    try { config = JSON.parse(await readFile(settingsFile, 'utf8')); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      config = {};
    }
    config[platform] = { shop, space: result.space, page: result.page };
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const staging = `${settingsFile}.${randomUUID()}.tmp`;
    await writeFile(staging, JSON.stringify(config, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await rename(staging, settingsFile);
    console.log('已校验并保存店铺绑定。打开工作台刷新「店铺连接」。');
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  terminal.close();
}
