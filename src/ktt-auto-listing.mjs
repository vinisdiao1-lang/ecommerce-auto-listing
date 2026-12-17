import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  kttFlexibleLibraryInput,
  readKttLibraryProductFlexible,
  saveKttLibraryProductFlexible,
} from './ego-ktt-library.mjs';
import { checkKttGroupPreview, kttGroupInput, prepareKttGroup } from './ego-ktt-group.mjs';

const exec = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const defaultDataDir = join(root, '.local');
const windowsImageScript = fileURLToPath(new URL('../scripts/windows-image.ps1', import.meta.url));
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const filenameOrder = new Intl.Collator('zh-CN', { numeric: true });

function safeSlug(value) {
  const cleaned = String(value ?? '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'item';
}

function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex');
}

async function sha256File(filePath) {
  return createHash('sha256').update(await readFile(filePath)).digest('hex');
}

function normalizePrice(value) {
  const raw = typeof value === 'number' ? String(value) : String(value ?? '').trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw);
  if (!match) throw new Error(`价格格式无效「${value}」，请填写非负数字（最多两位小数）。`);
  const intPart = match[1].replace(/^0+(?=\d)/, '');
  const fracPart = (match[2] ?? '').padEnd(2, '0');
  return `${intPart}.${fracPart}`;
}

export function expandManifestSkus(manifest, spu) {
  if (Array.isArray(manifest.skus) && manifest.skus.length) {
    return manifest.skus.map((sku) => ({
      code: String(sku.code ?? '').trim(),
      specs: sku.specs ?? {},
      price: normalizePrice(sku.price),
      stock: Number(sku.stock),
    }));
  }
  const price = normalizePrice(manifest.price);
  const stock = Number.isSafeInteger(manifest.stock) ? manifest.stock : Number(manifest.stock ?? 50);
  const colors = Array.isArray(manifest.colors) && manifest.colors.length
    ? manifest.colors.map((c) => String(c).trim()).filter(Boolean)
    : manifest.color ? [String(manifest.color).trim()] : [];
  const sizes = Array.isArray(manifest.sizes) && manifest.sizes.length
    ? manifest.sizes.map((s) => String(s).trim()).filter(Boolean)
    : manifest.size ? [String(manifest.size).trim()] : [];

  const baseCode = safeSlug(manifest.merchantCode || spu).slice(0, 20);
  if (!colors.length && !sizes.length) {
    return [{ code: baseCode.slice(0, 30), specs: manifest.specs ?? {}, price, stock }];
  }
  if (colors.length && sizes.length) {
    const skus = [];
    for (const [ci, color] of colors.entries()) {
      const colorTag = colors.length === 1 ? '' : `-C${ci + 1}`;
      for (const [si, size] of sizes.entries()) {
        const sizeTag = /^[a-zA-Z0-9]+$/.test(size) ? size.toUpperCase() : `S${si + 1}`;
        const code = `${baseCode}${colorTag}-${sizeTag}`.slice(0, 30);
        skus.push({ code, specs: { 颜色: color, 尺码: size }, price, stock });
      }
    }
    return skus;
  }
  if (colors.length) {
    return colors.map((color, idx) => ({
      code: `${baseCode}-C${idx + 1}`.slice(0, 30),
      specs: { 颜色: color },
      price,
      stock,
    }));
  }
  return sizes.map((size, idx) => {
    const sizeTag = /^[a-zA-Z0-9]+$/.test(size) ? size.toUpperCase() : `S${idx + 1}`;
    return { code: `${baseCode}-${sizeTag}`.slice(0, 30), specs: { 尺码: size }, price, stock };
  });
}

async function listImagesInDir(dirPath) {
  if (!existsSync(dirPath)) return [];
  const entries = await readdir(dirPath, { withFileTypes: true });
  return entries
    .filter((entry) => !entry.name.startsWith('.') && (entry.isFile() || entry.isSymbolicLink())
      && IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase()))
    .map((entry) => entry.name)
    .sort((a, b) => filenameOrder.compare(a, b))
    .map((name) => join(dirPath, name));
}

async function discoverRawImages(folder, manifest) {
  const resolveList = async (items) => {
    const out = [];
    for (const item of items) {
      const target = isAbsolute(item) ? item : resolve(folder, item);
      const real = await realpath(target);
      if (!(await stat(real)).isFile()) throw new Error(`图片路径不是文件：${item}`);
      out.push(real);
    }
    return out;
  };

  let main = [];
  let detail = [];
  if (Array.isArray(manifest.mainImages) && manifest.mainImages.length) {
    main = await resolveList(manifest.mainImages);
    detail = Array.isArray(manifest.detailImages) ? await resolveList(manifest.detailImages) : [];
  } else {
    const mainDir = existsSync(join(folder, '主图')) ? join(folder, '主图')
      : existsSync(join(folder, 'main')) ? join(folder, 'main') : null;
    const detailDir = existsSync(join(folder, '详情图')) ? join(folder, '详情图')
      : existsSync(join(folder, 'detail')) ? join(folder, 'detail') : null;
    if (mainDir) main = await listImagesInDir(mainDir);
    if (detailDir) detail = await listImagesInDir(detailDir);
  }

  if (!main.length && !detail.length) {
    const flat = await listImagesInDir(folder);
    if (!flat.length) {
      throw new Error(`目录「${folder}」中未找到可用图片（支持 PNG/JPG/JPEG/WEBP）。`);
    }
    main = [flat[0]];
    detail = flat.slice(1, 9);
  }
  const combined = [...main, ...detail].slice(0, 9);
  if (!combined.length) throw new Error('至少需要 1 张商品图片。');
  return {
    main: main.length ? main.slice(0, 9) : [combined[0]],
    detail: main.length ? detail.slice(0, Math.max(0, 9 - main.length)) : combined.slice(1),
  };
}

async function runWindowsImage(args) {
  return exec(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', windowsImageScript, ...args],
    { timeout: 30_000 },
  );
}

async function exportNormalizedJpeg(sourcePath, outPath) {
  const info = await stat(sourcePath);
  const ext = extname(sourcePath).toLowerCase();
  if ((ext === '.jpg' || ext === '.jpeg') && info.size <= 1_500_000) {
    await copyFile(sourcePath, outPath);
    return;
  }
  if (process.platform === 'darwin') {
    const { stdout } = await exec('/usr/bin/sips', ['-g', 'pixelWidth', sourcePath], { timeout: 15_000 });
    const width = Number(stdout.match(/pixelWidth:\s*(\d+)/)?.[1]) || 1080;
    const args = width > 1080
      ? ['--resampleWidth', '1080', '-s', 'format', 'jpeg', '-s', 'formatOptions', '90', sourcePath, '--out', outPath]
      : ['-s', 'format', 'jpeg', '-s', 'formatOptions', '90', sourcePath, '--out', outPath];
    await exec('/usr/bin/sips', args, { timeout: 25_000 });
    return;
  }
  if (process.platform === 'win32') {
    if (ext === '.webp') {
      throw new Error(`Windows 暂不支持自动转换 WEBP 图片「${basename(sourcePath)}」，请先转为 PNG 或 JPG。`);
    }
    const probe = JSON.parse((await runWindowsImage(['-Source', sourcePath])).stdout);
    const targetWidth = Math.max(1, Math.min(Number(probe.width) || 1080, 1080));
    await runWindowsImage(['-Source', sourcePath, '-Destination', outPath, '-Width', String(targetWidth)]);
    return;
  }
  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
    await copyFile(sourcePath, outPath);
    return;
  }
  throw new Error(`当前系统不支持自动转换图片格式「${ext}」，请提供 PNG 或 JPG。`);
}

async function stageImages(rawMain, rawDetail, stagingDir) {
  await mkdir(stagingDir, { recursive: true, mode: 0o700 });
  const supportsJpegExport = process.platform === 'darwin' || process.platform === 'win32';
  const stageGroup = async (files, prefix) => {
    const results = [];
    for (const [index, src] of files.entries()) {
      const hash = await sha256File(src);
      const ext = supportsJpegExport ? '.jpg' : (extname(src).toLowerCase() === '.png' ? '.png' : '.jpg');
      const target = join(stagingDir, `${prefix}-${String(index + 1).padStart(2, '0')}-${hash.slice(0, 8)}${ext}`);
      if (!existsSync(target)) {
        await exportNormalizedJpeg(src, target);
      }
      results.push({ path: target, sourcePath: src, sourceName: basename(src), sha256: hash });
    }
    return results;
  };
  const mainImages = await stageGroup(rawMain, 'main');
  const detailImages = await stageGroup(rawDetail, 'detail');
  return { mainImages, detailImages };
}

function resolveCopyImagePath(block, folder, allStaged) {
  if (Number.isInteger(block.imageIndex)) {
    const hit = allStaged[block.imageIndex];
    if (!hit) throw new Error(`图文块 imageIndex=${block.imageIndex} 超出商品图片数量（${allStaged.length}）。`);
    return hit.path;
  }
  const value = typeof block.value === 'string' ? block.value.trim() : '';
  if (!value) throw new Error('图片图文块必须提供 value 或 imageIndex。');
  const byName = allStaged.find((img) =>
    img.path === value
    || img.sourcePath === value
    || img.sourceName === value
    || img.sourceName === basename(value)
    || basename(img.path) === basename(value),
  );
  if (byName) return byName.path;
  return isAbsolute(value) ? value : resolve(folder, value);
}

export async function loadKttAutoPackage(folder, { dataDir = defaultDataDir } = {}) {
  const rootFolder = await realpath(folder);
  const manifestPath = join(rootFolder, 'product.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`商品目录缺少 product.json：${rootFolder}`);
  }
  const manifest = JSON.parse((await readFile(manifestPath, 'utf8')).replace(/^\uFEFF/, ''));
  const spu = String(manifest.spu || manifest.merchantCode || safeSlug(basename(rootFolder))).trim();
  if (!spu) throw new Error('无法确定商品 SPU 编码。');

  const skus = expandManifestSkus(manifest, spu);
  const { main: rawMain, detail: rawDetail } = await discoverRawImages(rootFolder, manifest);
  const stagingDir = join(dataDir, 'ktt-auto-staging', safeSlug(spu));
  const { mainImages, detailImages } = await stageImages(rawMain, rawDetail, stagingDir);
  const allStaged = [...mainImages, ...detailImages];

  const product = {
    folder: rootFolder,
    spu,
    title: String(manifest.title ?? '').trim(),
    description: typeof manifest.description === 'string' ? manifest.description.trim() : '',
    categoryPath: manifest.categoryPath,
    categoryKeyword: manifest.categoryKeyword,
    attributes: manifest.attributes ?? {},
    skus,
    mainImages,
    detailImages,
    productAnalysis: manifest.productAnalysis ?? null,
  };
  const libraryPayload = kttFlexibleLibraryInput(product);

  let rawCopy = manifest.groupCopy ?? null;
  const copyFile = join(rootFolder, 'group-copy.json');
  if (!rawCopy && existsSync(copyFile)) {
    rawCopy = JSON.parse((await readFile(copyFile, 'utf8')).replace(/^\uFEFF/, ''));
  }

  let groupPayload = null;
  if (rawCopy) {
    const resolvedInput = {
      ...rawCopy,
      productTitle: rawCopy.productTitle || product.title,
      analysis: rawCopy.analysis || product.productAnalysis,
    };
    if (Array.isArray(rawCopy.blocks) && rawCopy.blocks.length) {
      resolvedInput.blocks = rawCopy.blocks.map((block) =>
        block?.kind === 'image'
          ? { kind: 'image', value: resolveCopyImagePath(block, rootFolder, allStaged) }
          : block,
      );
    } else if (!rawCopy.images) {
      resolvedInput.images = allStaged.map((img) => img.path);
    } else {
      resolvedInput.images = rawCopy.images.map((val) => resolveCopyImagePath({ value: val }, rootFolder, allStaged));
    }
    groupPayload = await kttGroupInput(resolvedInput);
  }

  const fingerprint = sha256Text(JSON.stringify({
    spu,
    title: libraryPayload.title,
    description: libraryPayload.description,
    category: libraryPayload.category,
    skus: libraryPayload.skus,
    images: allStaged.map((img) => img.sha256),
    group: groupPayload ? { title: groupPayload.title, blocks: groupPayload.blocks.map((b) => (b.kind === 'text' ? b.value : basename(b.value))) } : null,
  }));

  return {
    folder: rootFolder,
    spu,
    fingerprint,
    product: { ...product, fingerprint },
    libraryPayload,
    groupInput: rawCopy ? {
      productTitle: groupPayload.productTitle,
      title: groupPayload.title,
      analysis: rawCopy.analysis || product.productAnalysis,
      blocks: groupPayload.blocks,
    } : null,
    groupPayload,
  };
}

export class KttAutoStore {
  constructor(dbPath = join(defaultDataDir, 'listing.sqlite')) {
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath, { timeout: 5000 });
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ktt_auto_runs (
        shop TEXT NOT NULL,
        spu TEXT NOT NULL,
        title TEXT NOT NULL,
        folder TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        stage TEXT NOT NULL CHECK (stage IN (
          'pending','library-save-intent','library-verified',
          'group-preview-intent','preview-verified','editor-ready','paused','failed'
        )),
        material_id TEXT,
        group_title TEXT,
        evidence_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(evidence_json)),
        last_error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (shop, spu)
      ) STRICT;
    `);
  }

  close() {
    this.db.close();
  }

  get(shop, spu) {
    const row = this.db.prepare('SELECT * FROM ktt_auto_runs WHERE shop=? AND spu=?').get(shop, spu);
    if (!row) return null;
    return { ...row, evidence: JSON.parse(row.evidence_json) };
  }

  list(shop) {
    const rows = shop
      ? this.db.prepare('SELECT * FROM ktt_auto_runs WHERE shop=? ORDER BY updated_at DESC').all(shop)
      : this.db.prepare('SELECT * FROM ktt_auto_runs ORDER BY updated_at DESC').all();
    return rows.map((row) => ({ ...row, evidence: JSON.parse(row.evidence_json) }));
  }

  upsert({ shop, spu, title, folder, fingerprint, stage, materialId = null, groupTitle = null, evidence = {}, lastError = null, attempts = 1 }) {
    this.db.prepare(`
      INSERT INTO ktt_auto_runs (shop, spu, title, folder, fingerprint, stage, material_id, group_title, evidence_json, last_error, attempts, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop, spu) DO UPDATE SET
        title=excluded.title,
        folder=excluded.folder,
        fingerprint=excluded.fingerprint,
        stage=excluded.stage,
        material_id=COALESCE(excluded.material_id, ktt_auto_runs.material_id),
        group_title=COALESCE(excluded.group_title, ktt_auto_runs.group_title),
        evidence_json=excluded.evidence_json,
        last_error=excluded.last_error,
        attempts=excluded.attempts,
        updated_at=excluded.updated_at
    `).run(
      shop, spu, title, folder, fingerprint, stage, materialId, groupTitle,
      JSON.stringify(evidence), lastError, attempts, new Date().toISOString(),
    );
    return this.get(shop, spu);
  }
}

export async function readBoundKttShop(dataDir = defaultDataDir) {
  try {
    const raw = JSON.parse((await readFile(join(dataDir, 'dashboard-platforms.json'), 'utf8')).replace(/^\uFEFF/, ''));
    return raw.ktt ?? {};
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

export async function runKttAutoProduct({
  folder,
  args = {},
  dryRun = false,
  savePreview = true,
  keepControl = false,
  force = false,
  dataDir = defaultDataDir,
  store: externalStore,
  drivers = {},
}) {
  const pkg = await loadKttAutoPackage(folder, { dataDir });
  const bound = await readBoundKttShop(dataDir);
  const target = {
    shop: (args.shop ?? bound.shop ?? '').trim(),
    space: args.space ?? bound.space ?? '0',
    page: args.page ?? bound.page ?? 'p1',
  };
  if (!target.shop) throw new Error('未配置快团团店铺名，请传 --shop 或先运行 03-Connect-Shop.cmd 绑定快团团店铺。');

  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const store = externalStore ?? new KttAutoStore(join(dataDir, 'listing.sqlite'));
  const saveLib = drivers.saveLibrary ?? saveKttLibraryProductFlexible;
  const readLib = drivers.readLibrary ?? readKttLibraryProductFlexible;
  const runGroup = drivers.prepareGroup ?? prepareKttGroup;
  const checkPreview = drivers.checkPreview ?? checkKttGroupPreview;

  try {
    const existing = store.get(target.shop, pkg.spu);
    const targetStage = pkg.groupInput ? (savePreview ? 'preview-verified' : 'editor-ready') : 'library-verified';

    if (!force && existing && existing.fingerprint === pkg.fingerprint && existing.stage === targetStage) {
      return {
        ok: true,
        state: 'skipped-duplicate',
        spu: pkg.spu,
        title: pkg.libraryPayload.title,
        materialId: existing.material_id,
        groupTitle: existing.group_title,
        stage: existing.stage,
        message: '该商品已完成上架且素材未变更，已跳过防重复。',
      };
    }

    if (dryRun) {
      return {
        ok: true,
        state: 'simulated',
        spu: pkg.spu,
        shop: target.shop,
        title: pkg.libraryPayload.title,
        category: pkg.libraryPayload.category,
        skus: pkg.libraryPayload.skus.length,
        images: pkg.libraryPayload.paths.length,
        hasGroupCopy: Boolean(pkg.groupInput),
        groupTitle: pkg.groupInput?.title ?? null,
        groupModules: pkg.groupInput?.blocks?.length ?? 0,
        savePreview: Boolean(pkg.groupInput && savePreview),
        existingStage: existing?.stage ?? null,
        fingerprint: pkg.fingerprint,
      };
    }

    const attempts = (existing?.attempts ?? 0) + 1;
    let materialId = existing?.material_id ?? null;
    let evidence = existing?.evidence ?? {};

    const libraryAlreadyVerified = existing && existing.fingerprint === pkg.fingerprint
      && ['library-verified', 'group-preview-intent', 'editor-ready', 'preview-verified'].includes(existing.stage)
      && Boolean(materialId);

    if (!libraryAlreadyVerified) {
      if (existing?.stage === 'library-save-intent') {
        const recovered = await readLib({ space: target.space, pageLabel: target.page, shop: target.shop, product: pkg.product });
        if (recovered?.state === 'library-verified') {
          materialId = recovered.materialId;
          evidence = { ...evidence, library: recovered };
          store.upsert({
            shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
            fingerprint: pkg.fingerprint, stage: 'library-verified', materialId, evidence, attempts,
          });
        }
      }
      if (!materialId) {
        const saved = await saveLib({
          space: target.space,
          pageLabel: target.page,
          shop: target.shop,
          product: pkg.product,
          onSave(preparedEvidence) {
            store.upsert({
              shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
              fingerprint: pkg.fingerprint, stage: 'library-save-intent',
              evidence: { ...evidence, beforeLibrarySave: preparedEvidence }, attempts,
            });
          },
        });
        if (saved?.state !== 'library-verified') {
          store.upsert({
            shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
            fingerprint: pkg.fingerprint, stage: 'paused', evidence: { ...evidence, library: saved },
            lastError: saved?.detail || '商品库保存结果未回读核实', attempts,
          });
          return { ok: false, state: 'manual', spu: pkg.spu, detail: saved?.detail || '商品库保存结果未回读核实' };
        }
        materialId = saved.materialId;
        evidence = { ...evidence, library: saved };
        store.upsert({
          shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
          fingerprint: pkg.fingerprint, stage: 'library-verified', materialId, evidence, attempts,
        });
      }
    }

    if (!pkg.groupInput) {
      return {
        ok: true,
        state: 'library-verified',
        spu: pkg.spu,
        title: pkg.libraryPayload.title,
        materialId,
        published: false,
        message: '已入库并回读校验（未提供 group-copy.json，跳过团购图文）。',
      };
    }

    if (existing?.stage === 'group-preview-intent' && savePreview) {
      const recoveredPreview = await checkPreview({ args: target, title: pkg.groupInput.title });
      if (recoveredPreview?.state === 'group-preview-verified') {
        evidence = { ...evidence, group: recoveredPreview };
        store.upsert({
          shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
          fingerprint: pkg.fingerprint, stage: 'preview-verified', materialId,
          groupTitle: pkg.groupInput.title, evidence, attempts,
        });
        return {
          ok: true,
          state: 'preview-verified',
          reused: true,
          spu: pkg.spu,
          title: pkg.libraryPayload.title,
          materialId,
          groupTitle: pkg.groupInput.title,
          previewStatus: '预览中',
          saved: true,
          published: false,
        };
      }
    }

    store.upsert({
      shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
      fingerprint: pkg.fingerprint, stage: 'group-preview-intent', materialId,
      groupTitle: pkg.groupInput.title, evidence, attempts,
    });

    const groupResult = await runGroup({
      args: target,
      input: { ...pkg.groupInput, savePreview, keepControl },
      execute: true,
    });

    if (groupResult?.state === 'group-preview-verified') {
      evidence = { ...evidence, group: groupResult };
      store.upsert({
        shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
        fingerprint: pkg.fingerprint, stage: 'preview-verified', materialId,
        groupTitle: pkg.groupInput.title, evidence, attempts,
      });
      return {
        ok: true,
        state: 'preview-verified',
        spu: pkg.spu,
        title: pkg.libraryPayload.title,
        materialId,
        groupTitle: pkg.groupInput.title,
        previewStatus: groupResult.previewStatus ?? '预览中',
        priceLine: groupResult.priceLine ?? null,
        modules: groupResult.modules,
        images: groupResult.images,
        saved: true,
        published: false,
      };
    }

    if (groupResult?.state === 'group-editor-ready') {
      evidence = { ...evidence, group: groupResult };
      store.upsert({
        shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
        fingerprint: pkg.fingerprint, stage: 'editor-ready', materialId,
        groupTitle: pkg.groupInput.title, evidence, attempts,
      });
      return {
        ok: true,
        state: 'editor-ready',
        spu: pkg.spu,
        title: pkg.libraryPayload.title,
        materialId,
        groupTitle: pkg.groupInput.title,
        modules: groupResult.modules,
        images: groupResult.images,
        saved: false,
        published: false,
      };
    }

    store.upsert({
      shop: target.shop, spu: pkg.spu, title: pkg.libraryPayload.title, folder: pkg.folder,
      fingerprint: pkg.fingerprint, stage: 'paused', materialId,
      groupTitle: pkg.groupInput.title, evidence: { ...evidence, group: groupResult },
      lastError: groupResult?.detail || '团购图文需要人工核对', attempts,
    });
    return {
      ok: false,
      state: 'manual',
      spu: pkg.spu,
      materialId,
      detail: groupResult?.detail || '团购图文需要人工核对',
    };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 400);
    if (!dryRun) {
      const existing = store.get(target.shop, pkg.spu);
      const isHuman = /人工|登录|验证码|验证|风控|授权/.test(message);
      store.upsert({
        shop: target.shop,
        spu: pkg.spu,
        title: pkg.libraryPayload.title,
        folder: pkg.folder,
        fingerprint: pkg.fingerprint,
        stage: isHuman ? 'paused' : 'failed',
        materialId: existing?.material_id ?? null,
        groupTitle: pkg.groupInput?.title ?? existing?.group_title ?? null,
        evidence: existing?.evidence ?? {},
        lastError: message,
        attempts: (existing?.attempts ?? 0) + 1,
      });
    }
    return { ok: false, state: /人工|登录|验证码|验证|风控|授权/.test(message) ? 'manual' : 'failed', spu: pkg.spu, error: message };
  } finally {
    if (!externalStore) store.close();
  }
}

export async function runKttAutoBatch({
  batchDir,
  args = {},
  dryRun = false,
  savePreview = true,
  maxRetries = 1,
  stopOnHuman = true,
  force = false,
  dataDir = defaultDataDir,
  drivers = {},
}) {
  const rootDir = await realpath(batchDir);
  const entries = (await readdir(rootDir, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.startsWith('_'))
    .map((entry) => entry.name)
    .sort((a, b) => filenameOrder.compare(a, b));

  if (!entries.length) {
    throw new Error(`批量目录「${rootDir}」下没有可上架的商品子目录（以 _ 或 . 开头的模板目录会自动忽略）。`);
  }

  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const store = new KttAutoStore(join(dataDir, 'listing.sqlite'));
  const results = [];
  let haltedForHuman = false;

  try {
    for (const [index, name] of entries.entries()) {
      const productDir = join(rootDir, name);
      if (haltedForHuman) {
        results.push({ folder: productDir, name, state: 'pending-paused', ok: false, message: '因前序商品需人工验证，本条已暂停等待恢复。' });
        continue;
      }
      const isLast = index === entries.length - 1;
      let outcome;
      for (let attempt = 0; attempt <= (dryRun ? 0 : maxRetries); attempt++) {
        try {
          outcome = await runKttAutoProduct({
            folder: productDir,
            args,
            dryRun,
            savePreview,
            keepControl: !isLast,
            force,
            dataDir,
            store,
            drivers,
          });
        } catch (error) {
          outcome = { ok: false, state: 'failed', error: String(error?.message || error) };
        }
        if (outcome.ok || outcome.state === 'manual' || outcome.state === 'skipped-duplicate') break;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, Math.min(2000 * (attempt + 1), 6000)));
        }
      }
      results.push({ name, folder: productDir, ...outcome });
      if (outcome.state === 'manual' && stopOnHuman) {
        haltedForHuman = true;
      }
    }
  } finally {
    store.close();
  }

  const summary = results.reduce((acc, item) => {
    acc[item.state] = (acc[item.state] ?? 0) + 1;
    return acc;
  }, {});

  const reportDir = join(dataDir, 'reports');
  await mkdir(reportDir, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportJsonPath = join(reportDir, `ktt-batch-${stamp}.json`);
  const reportMdPath = join(reportDir, `ktt-batch-${stamp}.md`);
  const reportData = {
    time: new Date().toISOString(),
    batchDir: rootDir,
    dryRun,
    savePreview,
    total: results.length,
    summary,
    results,
  };
  await writeFile(reportJsonPath, JSON.stringify(reportData, null, 2) + '\n', { mode: 0o600 });
  const mdLines = [
    `# 快团团批量上架报告 (${reportData.time})`,
    '',
    `- 批量目录：\`${rootDir}\``,
    `- 模式：${dryRun ? 'dry-run（仅校验）' : savePreview ? '商品库入库 + 团购图文 + 保存预览（不正式发布）' : '商品库入库 + 团购编辑页'}`,
    `- 汇总：共 ${results.length} 件｜${Object.entries(summary).map(([k, v]) => `${k}: ${v}`).join('，')}`,
    '',
    '| 目录 | SPU | 状态 | 商品库编号 | 团购标题 / 说明 |',
    '| --- | --- | --- | --- | --- |',
    ...results.map((r) =>
      `| ${r.name} | ${r.spu ?? '-'} | ${r.state} | ${r.materialId ?? '-'} | ${r.groupTitle || r.detail || r.error || r.message || '-'} |`,
    ),
    '',
  ];
  await writeFile(reportMdPath, mdLines.join('\n'), { mode: 0o600 });

  const allOk = results.every((r) => r.ok);
  const state = haltedForHuman ? 'manual' : allOk ? (dryRun ? 'simulated' : 'complete') : 'partial';
  return {
    ok: allOk,
    state,
    total: results.length,
    summary,
    results,
    reportJsonPath,
    reportMdPath,
  };
}

export async function initKttProductFolder({
  sourceDir,
  outDir,
  price,
  title,
  spu,
  categoryPath = ['女装/女士精品', '毛衣/针织衫', '毛衣/针织衫'],
  colors = ['默认色'],
  sizes = ['S', 'M', 'L'],
  stock = 50,
}) {
  const srcRoot = await realpath(sourceDir);
  const images = await listImagesInDir(srcRoot);
  if (!images.length) throw new Error(`源图片目录中没有找到 PNG/JPG/JPEG/WEBP 图片：${srcRoot}`);

  const slug = safeSlug(spu || basename(srcRoot));
  const targetDir = resolve(outDir || join(root, 'products-queue', slug));
  const mainDir = join(targetDir, 'main');
  const detailDir = join(targetDir, 'detail');
  await mkdir(mainDir, { recursive: true });
  await mkdir(detailDir, { recursive: true });

  const supportsJpegExport = process.platform === 'darwin' || process.platform === 'win32';
  const mainRel = [];
  const detailRel = [];
  for (const [idx, src] of images.slice(0, 9).entries()) {
    const ext = supportsJpegExport ? '.jpg' : extname(src).toLowerCase();
    const filename = `${String(idx + 1).padStart(2, '0')}${ext}`;
    const dest = idx === 0 ? join(mainDir, filename) : join(detailDir, filename);
    await exportNormalizedJpeg(src, dest);
    if (idx === 0) mainRel.push(`main/${filename}`);
    else detailRel.push(`detail/${filename}`);
  }

  const productSpu = spu || `ITEM-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${slug.slice(0, 12).toUpperCase()}`;
  const productTitle = title || `${basename(srcRoot)}（${colors.join('/')} ${sizes.join('/')}）`;
  const manifest = {
    spu: productSpu,
    title: productTitle,
    description: `${productTitle}｜价格 ¥${normalizePrice(price)}`,
    categoryPath,
    price: normalizePrice(price),
    stock: Number(stock),
    colors,
    sizes,
    mainImages: mainRel,
    detailImages: detailRel,
    productAnalysis: {
      features: '请查看实拍图后填写可见的外观、颜色、版型与细节特点',
      scenario: '请填写目标人群、使用场景与选购痛点',
      unknowns: '请填写图片无法核实的成分、尺码参数等待核实项',
    },
  };
  await writeFile(join(targetDir, 'product.json'), JSON.stringify(manifest, null, 2) + '\n');

  const blocks = [
    { kind: 'text', value: '✨【请在此替换开场痛点破冰文案】先用真实场景痛点切入，再引出本款核心亮点👇' },
    { kind: 'image', imageIndex: 0 },
    { kind: 'text', value: '🔍【请在此替换细节质感与卖点文案】结合实拍图逐条展示可见做工与搭配优势✨' },
    ...detailRel.map((_, i) => ({ kind: 'image', imageIndex: i + 1 })),
    { kind: 'text', value: `💰【请在此替换价格总结与选购提示】本次团购价 ¥${normalizePrice(price)}，颜色：${colors.join('/')}，尺码：${sizes.join('/')}，具体成分及平铺尺码下单前可联系团长核对💌` },
  ];
  const copy = {
    productTitle,
    title: `✨${productTitle}`,
    analysis: manifest.productAnalysis,
    blocks,
  };
  await writeFile(join(targetDir, 'group-copy.json'), JSON.stringify(copy, null, 2) + '\n');
  return { folder: targetDir, spu: productSpu, images: mainRel.length + detailRel.length };
}
