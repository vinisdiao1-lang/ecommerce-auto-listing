import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile, mkdir, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { maxTaskBytes, prepareDashboardInput } from './dashboard-intake.mjs';
import { createCatalog } from './dashboard-catalog.mjs';
import { readProduct } from './intake.mjs';
import { runPipeline, savePreparedDraft } from './pipeline.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const data = join(root, '.local');
const dashboard = join(root, 'dashboard');
const port = Number(process.env.LISTING_PANEL_PORT ?? 4317);
const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
const platforms = new Set(['doudian', 'ktt']);
const maxRequest = Math.ceil(maxTaskBytes * 4 / 3) + 1024 * 1024;
const uploadTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.pdf': 'application/pdf' };
const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
};

await mkdir(data, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(join(data, 'dashboard.sqlite'), { timeout: 5000 });
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS dashboard_jobs (
    id TEXT PRIMARY KEY,
    platform TEXT NOT NULL CHECK (platform IN ('doudian', 'ktt')),
    fingerprint TEXT NOT NULL,
    folder TEXT NOT NULL,
    title TEXT NOT NULL,
    merchant_code TEXT NOT NULL,
    target_json TEXT NOT NULL,
    state TEXT NOT NULL,
    message TEXT NOT NULL,
    result_json TEXT,
    input_json TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (platform, fingerprint, target_json)
  ) STRICT;
`);
if (!db.prepare('PRAGMA table_info(dashboard_jobs)').all().some(({ name }) => name === 'input_json')) {
  db.exec('ALTER TABLE dashboard_jobs ADD COLUMN input_json TEXT');
}
db.prepare("UPDATE dashboard_jobs SET state='queued', message='继续查询原任务' WHERE state='running'").run();
const catalog = createCatalog(db);

function reply(res, status, value, type = 'application/json; charset=utf-8', headers = {}) {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; object-src 'none'; frame-ancestors 'none'",
    ...headers,
  });
  res.end(type.startsWith('application/json') ? JSON.stringify(value) : value);
}

function jobInput(row) {
  return row.input_json ? JSON.parse(row.input_json) : {};
}

function jobAssets(row, input, result) {
  if (input.assetMode !== 'ready') return result.assets ?? [];
  return [
    ...input.main.map((file) => ({ ...file, path: join(row.folder, file.path), role: 'main' })),
    ...input.detail.map((file) => ({ ...file, path: join(row.folder, file.path), role: 'detail' })),
  ];
}

function whiteFiles(input) {
  return input.productImages ?? input.whiteImages ?? (input.white ? [input.white] : []);
}

function clientJob(row) {
  const result = row.result_json ? JSON.parse(row.result_json) : {};
  const input = jobInput(row);
  const base = `/api/jobs/${row.id}`;
  return {
    id: row.id,
    platform: row.platform,
    title: row.title,
    merchantCode: row.merchant_code,
    state: row.state,
    message: row.message,
    createdAt: row.created_at,
    remoteId: result.remoteId,
    group: result.group,
    assetMode: input.assetMode ?? 'ai',
    analysis: input.analysis,
    white: input.white ? { name: input.white.name, url: `${base}/white` } : null,
    whiteImages: whiteFiles(input).map(({ name }, index) => ({ name, url: `${base}/white/${index}` })),
    productImages: input.productImages?.map(({ name }, index) => ({ name, url: `${base}/white/${index}` })),
    referenceImages: (input.referenceImages ?? []).map(({ name }, index) => ({ name, url: `${base}/references/${index}` })),
    catalog: input.catalog ?? null,
    customInfo: input.customInfo ?? [],
    attachments: (input.attachments ?? []).map(({ name, files }, group) => ({
      name,
      files: files.map(({ name }, index) => ({ name, url: `${base}/attachments/${group}/${index}` })),
    })),
    assets: jobAssets(row, input, result).map(({ role, name }, index) => ({
      role,
      name,
      label: role === 'main' ? '主图' : '详情图',
      url: `${base}/assets/${index}`,
    })),
  };
}

async function settings() {
  try {
    return JSON.parse(await readFile(join(data, 'dashboard-platforms.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

async function platformStatus(config) {
  return {
    doudian: config.doudian
      ? { ready: true, reason: `已绑定 ${config.doudian.shop}，任务开始时会复核浏览器状态。` }
      : { ready: false, reason: '请在 Codex 中绑定已登录的抖店浏览器空间。' },
    ktt: {
      ready: Boolean(config.ktt?.space && config.ktt?.page && config.ktt?.shop),
      reason: config.ktt?.space && config.ktt?.page && config.ktt?.shop
        ? `已绑定 ${config.ktt.shop}，支持多品类多 SKU 自动入库、团购图文及保存预览。`
        : '可先登记商品任务，保存到商品库前需要绑定快团团会话。',
      loginUrl: config.ktt ? undefined : 'https://ktt.pinduoduo.com/login',
    },
    yxlz: {
      ready: Boolean(config.yxlz?.space && config.yxlz?.page && config.yxlz?.shop),
      reason: config.yxlz?.space && config.yxlz?.page && config.yxlz?.shop
        ? `已绑定 ${config.yxlz.shop}（优享丽州后台），自动上架流程待接入。`
        : '可在 ego(lite) 登录后台后运行 03-Connect-Shop.command 绑定优享丽州。',
    },
  };
}

async function inputJson(req, limit = maxRequest, tooLarge = '单个任务的文件合计不能超过 60 MB。') {
  if (req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new Error('请从本机管理面板提交任务。');
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error(tooLarge);
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function register(input) {
  if (!platforms.has(input?.platform) || input.action !== 'handoff') throw new Error('请选择一个目标平台。');
  let source;
  if (input.catalogId != null) {
    const entry = typeof input.catalogId === 'string' && catalog.get(input.catalogId);
    if (!entry) throw new Error('商品模板已不可用，请重新选择。');
    const { id, category, name } = entry;
    source = { id, category, name };
  }
  const { folder, fingerprint, title, merchantCode, metadata } = await prepareDashboardInput(input, data, source);
  const config = await settings();
  const target = JSON.stringify(config[input.platform] ?? {});
  const id = randomUUID();
  db.prepare(`
    INSERT OR IGNORE INTO dashboard_jobs
      (id, platform, fingerprint, folder, title, merchant_code, target_json, state, message, created_at, input_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.platform, fingerprint, folder, title, merchantCode, target,
    metadata.assetMode === 'ai' && !metadata.analysis ? 'needs-analysis' : 'queued',
    metadata.assetMode === 'ai' && !metadata.analysis ? '已保存产品图，等待商品特点和痛点分析。' : '已交给 Codex 流程',
    new Date().toISOString(), JSON.stringify(metadata));
  return clientJob(db.prepare('SELECT * FROM dashboard_jobs WHERE platform=? AND fingerprint=? AND target_json=?')
    .get(input.platform, fingerprint, target));
}

function save(row, state, message, result = {}) {
  db.prepare('UPDATE dashboard_jobs SET state=?, message=?, result_json=? WHERE id=?')
    .run(state, message, JSON.stringify(result), row.id);
}

async function processJob(row) {
  const input = jobInput(row);
  const ready = input.assetMode === 'ready';
  save(row, 'running', ready ? '正在读取已上传的商品素材。' : '正在调用琳琅 AI，并复用已受理的生成任务。');
  const config = JSON.parse(row.target_json);
  let preparedFolder = row.folder;
  let assets = jobAssets(row, input, {});
  if (!ready) {
    const generated = await runPipeline({ command: 'generate', folder: row.folder, platform: row.platform, analysis: input.analysis });
    if (generated.state === 'running') {
      save(row, 'running', '琳琅 AI 任务已受理，等待图片交付。');
      return;
    }
    if (generated.state !== 'images-ready') {
      save(row, 'blocked', generated.detailMessage ?? generated.reason ?? '琳琅 AI 需要处理后才能继续。');
      return;
    }
    preparedFolder = generated.folder;
    assets = [
      ...generated.main.map((path) => ({ role: 'main', path })),
      ...generated.detail.map((path) => ({ role: 'detail', path })),
    ];
  }
  try {
    const prepared = ready ? await readProduct(preparedFolder) : null;
    const enabled = (await platformStatus({ [row.platform]: config.shop ? config : undefined }))[row.platform];
    if (!enabled.ready) {
      save(row, 'handoff', enabled.reason, { assets });
      return;
    }
    if (row.platform === 'ktt') {
      const { registerKttLibraryProduct } = await import('./ktt-library-store.mjs');
      const result = await registerKttLibraryProduct({ product: prepared ?? await readProduct(preparedFolder), args: config, flexible: true });
      if (result.state === 'library-verified') {
        save(row, 'library-verified', result.reused ? '复用已核验的快团团商品库记录。' : '已保存到快团团商品库并核对。',
          { assets, remoteId: result.materialId });
      } else save(row, 'handoff', result.detailMessage ?? '快团团商品库需要回查。', { assets });
      return;
    }
    const draft = ready
      ? await savePreparedDraft({ product: prepared, args: config })
      : await runPipeline({ command: 'draft', folder: row.folder, platform: row.platform, args: config, analysis: input.analysis });
    const existing = draft.records?.find((record) => record.state === 'verified')?.remoteId;
    const remoteId = draft.draft?.remoteId ?? existing;
    if (remoteId) {
      save(row, 'draft-verified', existing ? '已有核验草稿，本次复用记录。' : '已保存到草稿箱并回读。', { assets, remoteId });
    } else {
      save(row, 'handoff', draft.detailMessage ?? '请在 Codex 中核对平台状态。', { assets });
    }
  } catch (error) {
    save(row, 'handoff', String(error.message).slice(0, 220), { assets });
  }
}

async function editGroup(row, input) {
  const result = row.result_json ? JSON.parse(row.result_json) : {};
  if (row.platform !== 'ktt' || row.state !== 'library-verified' || !result.remoteId || !result.assets?.length) {
    throw new Error('仅能从已核验的快团团商品库任务继续编辑图文。');
  }
  const configured = (await settings()).ktt;
  const bound = JSON.parse(row.target_json);
  if (!configured || configured.shop !== bound.shop) throw new Error('当前店铺与原商品任务绑定不一致。');
  const { prepareKttGroup } = await import('./ego-ktt-group.mjs');
  const group = await prepareKttGroup({
    args: configured,
    input: {
      productTitle: row.title,
      title: input?.title,
      opening: input?.opening,
      recommendation: input?.recommendation,
      tips: input?.tips,
      blocks: input?.blocks,
      savePreview: input?.savePreview === true,
      analysis: input?.analysis ?? jobInput(row).analysis,
      images: result.assets.map(({ path }) => path),
    },
    execute: true,
  });
  if (group.state === 'group-preview-verified') {
    save(row, row.state, '商品库已核验，团购图文已点击「保存预览」并回读为预览中（未发布）。', { ...result, group });
  } else if (group.state === 'group-editor-ready') {
    save(row, row.state, '商品库已核验，团购图文已填写，待你在快团团核对。', { ...result, group });
  }
  return group;
}

let working = false;
const lastChecked = new Map();
async function tick() {
  if (working) return;
  const row = db.prepare("SELECT * FROM dashboard_jobs WHERE state IN ('queued','running') ORDER BY created_at").all()
    .find(({ id }) => Date.now() - (lastChecked.get(id) ?? 0) > 8000);
  if (!row) return;
  working = true;
  try {
    await processJob(row);
  } catch (error) {
    save(row, 'failed', String(error.message).slice(0, 220));
  } finally {
    lastChecked.set(row.id, Date.now());
    working = false;
  }
}

async function localFile(file, folder) {
  try {
    const [target, root] = await Promise.all([realpath(file), realpath(folder)]);
    const path = relative(root, target);
    if (path && path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path)) return target;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function serveUpload(res, row, kind, first, second) {
  const input = jobInput(row);
  if (kind === 'assets') {
    const result = row.result_json ? JSON.parse(row.result_json) : {};
    const asset = jobAssets(row, input, result)[Number(first)];
    if (!asset) return false;
    const target = await localFile(asset.path, input.assetMode === 'ready' ? row.folder : join(data, 'ai-runs'));
    const type = target && uploadTypes[extname(target)];
    if (!type?.startsWith('image/')) return false;
    reply(res, 200, await readFile(target), type);
    return true;
  }

  const file = kind === 'white' ? whiteFiles(input)[Number(first)]
    : kind === 'references' ? input.referenceImages?.[Number(first)] : input.attachments?.[Number(first)]?.files[Number(second)];
  if (!file) return false;
  const target = await localFile(join(row.folder, file.path), row.folder);
  const type = target && uploadTypes[extname(target)];
  if (!type) return false;
  const name = encodeURIComponent(file.name.toWellFormed()).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);
  const headers = kind === 'attachments' ? { 'Content-Disposition': `attachment; filename*=UTF-8''${name}` } : {};
  reply(res, 200, await readFile(target), type, headers);
  return true;
}

async function serve(req, res) {
  if (req.headers.host !== host) return reply(res, 403, { error: '面板只接受本机地址。' });
  const { pathname } = new URL(req.url, origin);
  if (req.method === 'GET' && Object.hasOwn(staticFiles, pathname)) {
    const [name, type] = staticFiles[pathname];
    return reply(res, 200, await readFile(join(dashboard, name)), type);
  }
  if (req.method === 'GET' && pathname === '/api/status') {
    const jobs = db.prepare('SELECT * FROM dashboard_jobs ORDER BY created_at DESC LIMIT 100').all().map(clientJob);
    return reply(res, 200, { platforms: await platformStatus(await settings()), jobs });
  }
  if (req.method === 'GET' && pathname === '/api/catalog') return reply(res, 200, { templates: catalog.list() });
  const catalogTemplate = pathname.match(/^\/api\/catalog\/([0-9a-f-]{36})$/);
  if ((req.method === 'POST' && pathname === '/api/catalog') || (req.method === 'PUT' && catalogTemplate)) {
    try {
      const input = await inputJson(req, 128 * 1024, '模板文字超过保存上限。');
      return reply(res, catalogTemplate ? 200 : 201, { template: catalog.save(input, catalogTemplate?.[1]) });
    } catch (error) {
      return reply(res, 400, { error: String(error.message).slice(0, 220) });
    }
  }
  if (req.method === 'POST' && pathname === '/api/jobs') {
    try {
      return reply(res, 202, { job: await register(await inputJson(req)) });
    } catch (error) {
      return reply(res, 400, { error: String(error.message).slice(0, 220) });
    }
  }
  const task = pathname.match(/^\/api\/jobs\/([0-9a-f-]{36})(\/.*)?$/);
  if (req.method === 'POST' && task?.[2] === '/ktt-group') {
    const row = db.prepare('SELECT * FROM dashboard_jobs WHERE id=?').get(task[1]);
    if (!row) return reply(res, 404, { error: '找不到商品任务。' });
    try {
      const input = await inputJson(req, 32_768, '团购图文超过填写上限。');
      return reply(res, 200, { group: await editGroup(row, input) });
    } catch (error) {
      return reply(res, error.code === 'MERCHANT_BROWSER_BUSY' ? 409 : 400, { error: String(error.message).slice(0, 220) });
    }
  }
  if (req.method === 'GET' && task) {
    const row = db.prepare('SELECT * FROM dashboard_jobs WHERE id=?').get(task[1]);
    if (row) {
      if (!task[2]) return reply(res, 200, clientJob(row));
      const asset = task[2].match(/^\/assets\/(\d+)$/);
      const attachment = task[2].match(/^\/attachments\/(\d+)\/(\d+)$/);
      const white = task[2].match(/^\/white(?:\/(\d+))?$/);
      const reference = task[2].match(/^\/references\/(\d+)$/);
      if (asset && await serveUpload(res, row, 'assets', asset[1])) return;
      if (attachment && await serveUpload(res, row, 'attachments', attachment[1], attachment[2])) return;
      if (white && await serveUpload(res, row, 'white', white[1] ?? 0)) return;
      if (reference && await serveUpload(res, row, 'references', reference[1])) return;
    }
  }
  return reply(res, 404, { error: '找不到页面或任务资源。' });
}

const server = createServer((req, res) => {
  serve(req, res).catch(() => {
    if (!res.headersSent) reply(res, 500, { error: '读取本地任务失败。' });
    else res.end();
  });
});
server.listen(port, '127.0.0.1', () => {
  console.log(`管理面板已启动 ${origin}`);
  setInterval(() => { void tick(); }, 2000);
});
