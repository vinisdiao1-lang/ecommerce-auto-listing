import { chromeExecutable, egoExecutable } from './native-tools.mjs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { basename } from 'node:path';
import { readProduct } from './intake.mjs';
import { withMerchantBrowser } from './merchant-lock.mjs';

const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>本地电商预演</title>
<h1>本地电商预演</h1><button id="start">新建模拟表单</button>
<form hidden>
<label>商品标题 <input id="title"></label><label>商家编码 <input id="code"></label>
<label>规格 <input id="spec"></label><label>价格 <input id="price"></label>
<label>库存 <input id="stock"></label><label>主图 <input id="main" type="file" multiple></label>
<label>详情图 <input id="detail" type="file" multiple></label>
<button type="submit" id="save">保存模拟草稿</button>
</form><output id="receipt"></output>
<script>
const form = document.querySelector('form');
const fields = ['title','code','spec','price','stock','main','detail'];
document.querySelector('#start').onclick = () => { form.hidden = false; };
form.onsubmit = (event) => {
  event.preventDefault();
  document.querySelector('#receipt').textContent = JSON.stringify(Object.fromEntries(fields.map(name => {
    const input = document.getElementById(name);
    return [name, input.type === 'file' ? Array.from(input.files, file => file.name) : input.value];
  })));
};
</script></html>`;

async function testEgo(url, values, main, detail) {
  const request = JSON.stringify({ url, values, main, detail, name: `电商本地验收 ${randomUUID()}` });
  const script = `const input = ${request};
const task = await taskSpace(input.name);
try {
  const page = task.page('p1');
  await page.goto(input.url, { timeout: 10000 });
  const title = await page.title();
  if (title !== '本地电商预演') throw new Error('Unexpected fixture');
  await page.click('#start', {label:'打开本地模拟表单'});
  for (const [field, value] of Object.entries(input.values)) await page.fill('#' + field, value);
  await page.setInputFiles('#main', input.main);
  await page.setInputFiles('#detail', input.detail);
  await page.click('#save', {label:'保存本地模拟草稿'});
  const result = await page.evaluate(() => document.querySelector('#receipt').textContent);
  console.log('ACCEPTANCE_RESULT ' + result);
} finally {
  await task.finish({keep: []});
}`;
  const { stdout, stderr } = await new Promise((resolve, reject) => {
    const child = execFile(egoExecutable, ['nodejs'], { timeout: 35_000 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(error.code === 'ENOENT' ? '找不到 ego-browser。' : 'ego-browser 未能完成本机模拟浏览器任务。'));
      } else resolve({ stdout, stderr });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(script);
  });
  const line = `${stdout}\n${stderr}`.split('\n').find((item) => item.startsWith('ACCEPTANCE_RESULT '));
  if (!line) throw new Error('ego-browser 未返回模拟表单回读结果。');
  return JSON.parse(line.slice('ACCEPTANCE_RESULT '.length));
}

async function testPlaywright(url, values, main, detail) {
  const { chromium } = await import('playwright');
  const executablePath = process.env.CHROME_EXECUTABLE || (process.platform === 'win32' ? chromeExecutable : undefined);
  const browser = await chromium.launch(executablePath ? { executablePath, headless: true } : { channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    if (await page.title() !== '本地电商预演') throw new Error('Unexpected fixture');
    await page.locator('#start').click();
    for (const [field, value] of Object.entries(values)) await page.locator('#' + field).fill(value);
    await page.locator('#main').setInputFiles(main);
    await page.locator('#detail').setInputFiles(detail);
    await page.locator('#save').click();
    return JSON.parse(await page.locator('#receipt').textContent());
  } finally {
    await browser.close();
  }
}

export async function runAcceptance({ folder, browser = true, readStatus }) {
  const product = await readProduct(folder);
  const status = readStatus();
  const checks = {
    material: { state: 'passed', mainImages: product.mainImages.length, detailImages: product.detailImages.length, skus: product.skus.length },
    database: {
      state: status.databases.listing && status.databases.dashboard ? 'passed' : 'failed',
      listings: status.records.length,
      jobs: status.jobs.length,
    },
  };
  if (browser) {
    const [sku] = product.skus;
    const values = { title: product.title, code: sku.code, spec: JSON.stringify(sku.specs), price: sku.price, stock: String(sku.stock) };
    const main = product.mainImages.map(({ path }) => path);
    const detail = product.detailImages.map(({ path }) => path);
    const expected = JSON.stringify({ ...values, main: main.map((path) => basename(path)), detail: detail.map((path) => basename(path)) });
    const server = createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const url = `http://127.0.0.1:${server.address().port}`;
    try {
      for (const [name, test] of Object.entries({ ego: testEgo, playwright: testPlaywright })) {
        const start = performance.now();
        try {
          const actual = name === 'ego'
            ? await withMerchantBrowser(() => test(url, values, main, detail))
            : await test(url, values, main, detail);
          if (JSON.stringify(actual) !== expected) throw new Error('回读到的表单字段或图片顺序不一致。');
          checks[name] = { state: 'passed', durationMs: Math.round(performance.now() - start) };
        } catch (error) {
          checks[name] = { state: 'failed', message: String(error.message).split('\n')[0].slice(0, 300) };
        }
      }
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
  return { state: Object.values(checks).every(({ state }) => state === 'passed') ? 'passed' : 'failed', scope: 'local-fixture-no-merchant-write', checks };
}
