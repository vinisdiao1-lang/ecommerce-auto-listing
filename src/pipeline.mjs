import { mkdir, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { prepareCanvasInput, prepareGeneratedProduct } from './ai-assets.mjs';
import { readSourceProduct } from './intake.mjs';
import { ListingStore } from './store.mjs';
import { readProductAnalysis } from './product-editorial.mjs';

const dataDir = fileURLToPath(new URL('../.local/', import.meta.url));
const help = `npm run pipeline -- <命令>

  plan <商品目录>
  generate <商品目录>
  draft <商品目录> --shop <店铺名称> --space <ego 空间 ID> --page <已授权页面标签>

plan 校验琳琅 AI 请求，generate 生成并准备上架素材，draft 生成素材或复用原任务并保存抖店草稿。`;

function requireTarget({ shop, space, page }) {
  if (!shop?.trim() || !/^[1-9]\d*$/.test(space ?? '') || !/^p[1-9]\d*$/.test(page ?? '')) {
    throw new Error('需要已登录的抖店店铺名称、ego(lite) 空间 ID 和页面标签。');
  }
}

function existingDraft(store, product, shop) {
  const records = store.findDraftsForSkus(shop, product.skus.map((sku) => sku.code));
  if (records.length) return { state: 'existing-draft-record', records };
  const sameSpu = store.show(product.spu)?.records.find((record) => record.scope === shop);
  if (sameSpu) return { state: 'existing-draft-record', records: [sameSpu] };
}

export async function savePreparedDraft({ product, args, store }) {
  requireTarget(args);
  const local = store ?? new ListingStore(join(dataDir, 'listing.sqlite'));
  const shop = args.shop.trim();
  const key = { spu: product.spu, scope: shop };
  let started = false;
  try {
    const existing = existingDraft(local, product, shop);
    if (existing) return existing;
    const { createDraft, assertSupport } = await import('./ego-create-draft.mjs');
    assertSupport(product);
    local.register(product);
    const draft = await createDraft({
      space: Number(args.space),
      pageLabel: args.page,
      shop,
      product,
      onSave: () => {
        local.begin({ ...key, fingerprint: product.fingerprint });
        started = true;
      },
    });
    return {
      state: 'draft-verified',
      productFolder: product.folder,
      draft: local.verify({ ...key, remoteId: draft.remoteId, evidence: draft.evidence }),
    };
  } catch (error) {
    if (started) local.pause({ ...key, reason: '草稿保存后需回读核实', detail: String(error.message).slice(0, 1000) });
    throw error;
  } finally {
    if (!store) local.close();
  }
}

export async function runPipeline({ command, folder, args = {}, platform = 'doudian', analysis, imageWorkflow }) {
  if (!['doudian', 'ktt'].includes(platform)) throw new Error('未知商品平台。');
  if (!['plan', 'generate', 'draft'].includes(command)) throw new Error('未知商品操作。');
  if (imageWorkflow !== undefined && imageWorkflow !== 'one-click-g26') throw new Error('未知图片生成流程。');
  if (command === 'draft' && platform === 'ktt') {
    return { state: 'blocked', reason: 'KTT_WORKFLOW_UNVERIFIED', detailMessage: '快团团账号的商品创建和保存动作待验证。' };
  }
  const source = await readSourceProduct(folder);
  const profile = readProductAnalysis(analysis ?? source.analysis);
  if (profile) {
    source.analysis = profile;
    source.fingerprint = createHash('sha256').update(JSON.stringify([source.fingerprint, profile])).digest('hex');
  } else {
    if (imageWorkflow) return { state: 'blocked', reason: 'PRODUCT_ANALYSIS_REQUIRED',
      detailMessage: '请先查看产品图并填写已核实特点、目标人群与使用痛点。' };
    const legacy = join(dataDir, 'ai-runs', 'product-reference-1', source.fingerprint, 'canvasai');
    const started = await Promise.all(['main', 'detail'].map((role) =>
      access(join(legacy, `${role}.started.json`)).then(() => true, () => false)));
    if (!started.every(Boolean)) return { state: 'blocked', reason: 'PRODUCT_ANALYSIS_REQUIRED',
      detailMessage: '请先查看产品图并填写已核实特点、目标人群与使用痛点。' };
  }
  const shop = args.shop?.trim();
  let store;
  try {
    if (command === 'draft') {
      requireTarget(args);
      await mkdir(dataDir, { recursive: true, mode: 0o700 });
      store = new ListingStore(join(dataDir, 'listing.sqlite'));
      const existing = existingDraft(store, source, shop);
      if (existing) return existing;
      const { assertSupport } = await import('./ego-create-draft.mjs');
      assertSupport(source);
    }

    const { runDir, input } = await prepareCanvasInput(source, join(dataDir, 'ai-runs'), imageWorkflow);
    const { generateImages } = await import('./canvasai-client.mjs');
    const result = await generateImages({ input, runDir, execute: command !== 'plan' });
    if (result.state !== 'complete') return { ...result, runDir };

    const product = await prepareGeneratedProduct(source, runDir, result);
    if (command !== 'draft') {
      return {
        state: 'images-ready',
        folder: product.folder,
        main: product.mainImages.map((image) => image.path),
        detail: product.detailImages.map((image) => image.path),
        jobs: result.jobs,
      };
    }

    return await savePreparedDraft({ product, args, store });
  } finally {
    store?.close();
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || ['--help', '-h', 'help'].includes(command)) {
    console.log(help);
    return;
  }
  if (!['plan', 'generate', 'draft'].includes(command)) throw new Error('未知命令，请运行 npm run pipeline -- help。');
  const { positionals, values } = parseArgs({
    args,
    options: command === 'draft' ? {
      shop: { type: 'string' },
      space: { type: 'string' },
      page: { type: 'string' },
    } : {},
    allowPositionals: true,
  });
  if (positionals.length !== 1) throw new Error('请提供一个商品素材目录。');
  const result = await runPipeline({ command, folder: positionals[0], args: values });
  console.log(JSON.stringify(result, null, 2));
  if (result.state === 'blocked') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
