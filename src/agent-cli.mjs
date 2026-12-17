import { egoExecutable, canvasExecutable, chromeExecutable } from './native-tools.mjs';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { readBatch, readProduct, readSourceProduct } from './intake.mjs';
import { ListingStore } from './store.mjs';
import { readProductAnalysis } from './product-editorial.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const local = join(root, '.local');
const workBuddy = process.env.WORKBUDDY_APP || '/Applications/WorkBuddy.app';
const cliPath = join(workBuddy, 'Contents/Resources/app.asar.unpacked/cli/bin/codebuddy');
const actions = ['doctor', 'status', 'material', 'plan', 'generate', 'draft', 'ktt-library', 'ktt-group', 'ktt-auto', 'ktt-batch', 'inspect',
  'draft-readback', 'task-show', 'task-resume', 'task-analyze', 'acceptance', 'yxlz-listing'];
const platforms = {
  doudian: { remote: 'verified-single-sku-apparel-draft' },
  ktt: { remote: 'library-and-preview-verified-multi-sku' },
  jushuitan: { remote: 'not-implemented' },
  yxlz: { remote: 'listing-verified' },
};

function required(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空。`);
  return value.trim();
}

function folder(input) {
  const path = required(input.folder, '素材目录');
  if (!isAbsolute(path)) throw new Error('素材目录须使用绝对路径。');
  return path;
}

function status() {
  const listingPath = join(local, 'listing.sqlite');
  const dashboardPath = join(local, 'dashboard.sqlite');
  const listing = existsSync(listingPath) ? new ListingStore(listingPath, { readOnly: true }) : null;
  let dashboard;
  try {
    if (existsSync(dashboardPath)) dashboard = new DatabaseSync(dashboardPath, { readOnly: true, timeout: 1000 });
    return {
      platforms,
      ...(listing?.status() ?? { records: [], unstarted: [] }),
      jobs: dashboard?.prepare(`SELECT id, platform, title, state, created_at AS createdAt
        FROM dashboard_jobs ORDER BY created_at DESC LIMIT 100`).all() ?? [],
      databases: { listing: Boolean(listing), dashboard: Boolean(dashboard) },
    };
  } finally {
    listing?.close();
    dashboard?.close();
  }
}

function version(command, args = ['--version']) {
  const { status, stdout, stderr } = spawnSync(command, args, { encoding: 'utf8', timeout: 5000 });
  return status === 0 ? (stdout?.trim() || stderr?.trim())?.split('\n')[0] ?? null : null;
}

function doctor() {
  const canvasVersion = version(canvasExecutable, ['version']);
  let canvasAppVersion = null;
  try { canvasAppVersion = JSON.parse(canvasVersion)?.data?.appVersion ?? null; } catch {}
  const directories = ['.workbuddy', '.codebuddy'].map((name) => {
    const base = join(homedir(), name, 'skills');
    return { host: name, manager: existsSync(join(base, 'ecommerce-manager', 'SKILL.md')),
      ego: existsSync(join(base, 'ego-browser', 'SKILL.md')) };
  });
  return {
    root,
    node: process.versions.node,
    platform: process.platform,
    sqlite: process.versions.sqlite,
    ego: version(egoExecutable),
    canvasAppVersion,
    playwright: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies.playwright,
    playwrightInstalled: existsSync(join(root, 'node_modules/playwright/package.json')),
    chromeInstalled: Boolean(chromeExecutable && existsSync(chromeExecutable)),
    workBuddy: process.platform === 'win32' ? null : version('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', join(workBuddy, 'Contents/Info.plist')]),
    codeBuddy: version(cliPath),
    antigravity: {
      appVersion: process.platform === 'darwin'
        ? version('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', '/Applications/Antigravity.app/Contents/Info.plist'])
        : version('agy'),
      skill: existsSync(join(root, '.agents', 'skills', 'antigravity-ecommerce', 'SKILL.md')),
    },
    skills: directories,
  };
}

async function target(platform, input) {
  let bindings;
  try {
    bindings = JSON.parse(await readFile(join(local, 'dashboard-platforms.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    bindings = {};
  }
  const args = { ...bindings[platform] };
  for (const key of ['shop', 'space', 'page']) if (input[key] !== undefined) args[key] = input[key];
  return args;
}

async function inspect(platform, input, args) {
  const session = { space: args.space, pageLabel: args.page, shop: args.shop };
  if (platform === 'doudian') return (await import('./ego-create-draft.mjs')).inspectDoudianSession(session);
  if (platform === 'ktt') {
    return (await import('./ego-ktt-draft.mjs')).inspectKttDraft({ ...session, surface: input.surface ?? 'library' });
  }
  return { state: 'blocked', reason: 'JUSHUITAN_NOT_IMPLEMENTED' };
}

async function dispatch(action, input, step) {
  if (action === 'doctor') return step('native-dependency-check', doctor);
  if (action === 'status') return step('read-shared-databases', status);
  if (action === 'acceptance') {
    const { runAcceptance } = await import('./agent-acceptance.mjs');
    return step('run-local-acceptance', () => runAcceptance({
      folder: input.folder ? folder(input) : existsSync(join(root, 'examples/acceptance/product.json'))
        ? join(root, 'examples/acceptance') : join(local, 'test-products/yellow-jacket'),
      browser: input.browser !== false,
      readStatus: status,
    }));
  }
  if (action === 'material') {
    const readers = { source: readSourceProduct, prepared: readProduct, batch: readBatch };
    const kind = input.kind ?? 'source';
    if (!Object.hasOwn(readers, kind)) throw new Error('kind 必须是 source、prepared 或 batch。');
    return step('read-material', () => readers[kind](folder(input)));
  }
  if (action === 'task-analyze') return step('save-product-analysis', () => {
    const id = required(input.id, '任务 ID');
    const analysis = readProductAnalysis(input.analysis);
    if (!analysis) throw new Error('请提供产品分析。');
    const db = new DatabaseSync(join(local, 'dashboard.sqlite'), { timeout: 5000 });
    try {
      const row = db.prepare("SELECT input_json FROM dashboard_jobs WHERE id=? AND state='needs-analysis'").get(id);
      if (!row) throw new Error('任务不存在，或已过产品分析阶段。');
      const stored = { ...JSON.parse(row.input_json), analysis };
      const result = db.prepare("UPDATE dashboard_jobs SET input_json=?, state='queued', message=? WHERE id=? AND state='needs-analysis'")
        .run(JSON.stringify(stored), '已完成产品分析，等待出图。', id);
      if (!result.changes) throw new Error('商品分析已由另一任务提交。');
      return { state: 'queued', id, analysis };
    } finally { db.close(); }
  });
  if (['task-show', 'task-resume'].includes(action)) {
    return step('shared-dashboard-task', async () => {
      const id = required(input.id, '任务 ID');
      const op = action === 'task-show' ? 'show' : 'resume';
      const { stdout } = await exec(process.execPath, [join(root, 'src/dashboard-task.mjs'), op, id], { timeout: 6000 });
      return JSON.parse(stdout);
    });
  }

  const platform = input.platform ?? (['ktt-library', 'ktt-group', 'ktt-auto', 'ktt-batch'].includes(action) ? 'ktt' : 'doudian');
  if (!Object.hasOwn(platforms, platform)) throw new Error('platform 必须是 doudian、ktt、jushuitan 或 yxlz。');
  if (platform === 'yxlz') {
    if (action === 'inspect') return step('inspect-yxlz-session', async () => {
      const binding = await target(platform, input);
      return {
        state: binding.space && binding.page && binding.shop ? 'session-bound' : 'blocked',
        space: binding.space ?? null,
        page: binding.page ?? null,
        shop: binding.shop ?? null,
        reason: '优享丽州会话已绑定，可执行自动上架（yxlz-listing）。',
      };
    });
    if (action === 'yxlz-listing') {
      const args = await step('read-shared-platform-binding', () => target(platform, input));
      const directory = folder(input);
      const kind = input.kind ?? 'source';
      const product = await step('read-listing-material', () => (kind === 'prepared' ? readProduct : readSourceProduct)(directory));
      if (input.execute !== true) {
        const { yxlzListingInput } = await import('./ego-yxlz-listing.mjs');
        const payload = yxlzListingInput(product);
        return { state: 'simulated', title: payload.title, image: payload.imagePath, price: payload.price, stock: payload.stock };
      }
      const { listToYxlz } = await import('./ego-yxlz-listing.mjs');
      return step('save-yxlz-listing', () => listToYxlz({ product, args }));
    }
    return { state: 'blocked', reason: 'YXLZ_ACTION_UNKNOWN', detailMessage: `优享丽州不支持动作「${action}」。` };
  }
  if (action === 'plan' || action === 'generate') {
    const { runPipeline } = await import('./pipeline.mjs');
    return step('shared-canvasai-pipeline', () => runPipeline({ command: action, folder: folder(input),
      platform: platform === 'ktt' ? 'ktt' : 'doudian', analysis: input.analysis, imageWorkflow: input.imageWorkflow }));
  }
  if (platform === 'jushuitan') return { state: 'blocked', reason: 'JUSHUITAN_NOT_IMPLEMENTED' };
  const args = await step('read-shared-platform-binding', () => target(platform, input));
  if (action === 'ktt-auto') {
    if (platform !== 'ktt') throw new Error('ktt-auto 仅用于快团团。');
    const { runKttAutoProduct } = await import('./ktt-auto-listing.mjs');
    return step('ktt-auto-product', () => runKttAutoProduct({
      folder: folder(input),
      args,
      dryRun: input.execute !== true,
      savePreview: input.savePreview !== false,
      force: input.force === true,
    }));
  }
  if (action === 'ktt-batch') {
    if (platform !== 'ktt') throw new Error('ktt-batch 仅用于快团团。');
    const batchDir = required(input.batchDir ?? input.folder, '批量商品目录');
    if (!isAbsolute(batchDir)) throw new Error('批量商品目录须使用绝对路径。');
    const { runKttAutoBatch } = await import('./ktt-auto-listing.mjs');
    return step('ktt-auto-batch', () => runKttAutoBatch({
      batchDir,
      args,
      dryRun: input.execute !== true,
      savePreview: input.savePreview !== false,
      maxRetries: Number.isInteger(input.maxRetries) ? input.maxRetries : 1,
      force: input.force === true,
    }));
  }
  if (action === 'ktt-group') {
    if (platform !== 'ktt') throw new Error('团购图文仅用于快团团。');
    const { prepareKttGroup } = await import('./ego-ktt-group.mjs');
    return step('fill-ktt-group-introduction', () => prepareKttGroup({ args, input, execute: input.execute === true }));
  }
  if (action === 'ktt-library') {
    if (platform !== 'ktt') throw new Error('商品库动作仅用于快团团。');
    const product = await step('read-prepared-material', () => readProduct(folder(input)));
    if (input.execute !== true) {
      const { kttFlexibleLibraryInput, kttLibraryInput } = await import('./ego-ktt-library.mjs');
      const payload = input.flexible ? kttFlexibleLibraryInput(product) : kttLibraryInput(product);
      return { state: 'simulated', title: payload.title, code: payload.code, skus: payload.skus.length, images: payload.paths.length };
    }
    const { registerKttLibraryProduct } = await import('./ktt-library-store.mjs');
    return step('save-ktt-library-and-read-back', () => registerKttLibraryProduct({ product, args, flexible: input.flexible === true }));
  }
  if (action === 'inspect') return step('inspect-merchant', () => inspect(platform, input, args));
  if (action === 'draft-readback') {
    if (platform !== 'doudian') return { state: 'blocked', reason: 'DRAFT_READBACK_UNVERIFIED' };
    const { lookupEgoDraft } = await import('./browser.mjs');
    return step('read-back-existing-draft', () => lookupEgoDraft({
      space: args.space,
      pageLabel: args.page,
      productId: required(input.remoteId, '草稿商品 ID'),
      shop: args.shop,
    }));
  }
  if (platform === 'ktt') return { state: 'blocked', reason: 'KTT_WORKFLOW_UNVERIFIED' };
  const kind = input.kind ?? 'source';
  if (!['source', 'prepared'].includes(kind)) throw new Error('kind 必须是 source 或 prepared。');
  const directory = folder(input);
  if (input.execute !== true || kind === 'prepared') {
    const product = await step('read-draft-material', () => (kind === 'prepared' ? readProduct : readSourceProduct)(directory));
    if (input.execute !== true) {
      const { assertSupport } = await import('./ego-create-draft.mjs');
      await step('check-verified-workflow', () => assertSupport(product));
      return { state: 'simulated', spu: product.spu, categoryPath: product.categoryPath, skus: product.skus.length };
    }
    const { savePreparedDraft } = await import('./pipeline.mjs');
    return step('shared-doudian-draft', () => savePreparedDraft({ product, args }));
  }
  const { runPipeline } = await import('./pipeline.mjs');
  return step('shared-doudian-draft', () => runPipeline({
    command: action, folder: directory, args, platform, analysis: input.analysis, imageWorkflow: input.imageWorkflow,
  }));
}

async function inputObject(path) {
  if (!path) return {};
  let text;
  if (path === '-') {
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 1_000_000) throw new Error('JSON 参数超过 1 MB。');
      chunks.push(chunk);
    }
    text = Buffer.concat(chunks).toString('utf8');
  } else {
    if (!isAbsolute(path)) throw new Error('--input 须使用绝对路径或 -。');
    text = await readFile(path, 'utf8');
    if (text.length > 1_000_000) throw new Error('JSON 参数超过 1 MB。');
  }
  // Strip UTF-8 BOM produced by Windows PowerShell Set-Content -Encoding UTF8.
  const result = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('输入应为 JSON 对象。');
  return result;
}

let action;
let agent = 'local';
let envelope;
const trace = [];
const started = performance.now();
async function step(name, work) {
  const at = performance.now();
  try { return await work(); }
  finally { trace.push({ name, durationMs: Math.round(performance.now() - at) }); }
}
try {
  const { positionals, values } = parseArgs({
    options: { input: { type: 'string' }, agent: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
    allowPositionals: true,
  });
  [action] = positionals;
  agent = values.agent ?? 'local';
  if (!['local', 'codex', 'workbuddy', 'antigravity'].includes(agent)) throw new Error('未知宿主。');
  if (values.help || !action || action === 'help') envelope = { ok: true, state: 'help', data: { actions } };
  else {
    if (positionals.length !== 1 || !actions.includes(action)) throw new Error('未知工作流程命令。');
    const data = await dispatch(action, await inputObject(values.input), step);
    const state = data.state ?? 'complete';
    envelope = { ok: !['failed', 'blocked', 'manual'].includes(state), state, data };
  }
} catch (error) {
  envelope = { ok: false, state: error.code === 'MERCHANT_BROWSER_BUSY' ? 'busy' : 'failed',
    error: { code: error.code || 'WORKFLOW_ERROR', message: String(error.message).split('\n')[0].slice(0, 400) } };
}
const metrics = { durationMs: Math.round(performance.now() - started), steps: trace.length, trace, agentTokens: null };
const result = { ...envelope, action, agent, metrics };
try {
  await mkdir(local, { recursive: true, mode: 0o700 });
  await appendFile(join(local, 'agent-runs.jsonl'), JSON.stringify({
    time: new Date().toISOString(), action, agent, state: result.state, ok: result.ok,
    durationMs: metrics.durationMs, steps: metrics.steps,
  }) + '\n', { mode: 0o600 });
} catch {
  result.logState = 'unavailable';
}
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = ['manual', 'blocked', 'busy'].includes(result.state) ? 2 : 1;
