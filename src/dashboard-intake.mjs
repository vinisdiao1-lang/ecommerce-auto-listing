import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { maxSourceImages, readProduct, readSourceProduct } from './intake.mjs';
import { readProductAnalysis } from './product-editorial.mjs';

export const maxTaskBytes = 60 * 1024 * 1024;
const maxFileBytes = 10 * 1024 * 1024;
const maxBase64 = Math.ceil(maxFileBytes / 3) * 4;
const signatures = [
  ['png', '89504e470d0a1a0a'],
  ['jpg', 'ffd8ff'],
  ['pdf', '255044462d'],
];

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function requiredText(value, limit, label) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) {
    throw new Error(`${label}不能为空且最多 ${limit} 个字符。`);
  }
  return value.trim();
}

function list(value, max, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) throw new Error(`${label}最多 ${max} 项。`);
  return value;
}

function uniqueNames(entries, label) {
  if (new Set(entries.map(({ name }) => name)).size !== entries.length) {
    throw new Error(`${label}名称不能重复。`);
  }
  return entries;
}

export function readDashboardFields(input) {
  const assetMode = input.assetMode ?? 'ai';
  if (assetMode !== 'ai' && assetMode !== 'ready') throw new Error('请选择素材处理方式。');
  if (!Array.isArray(input.categoryPath) || !input.categoryPath.length || input.categoryPath.length > 12) {
    throw new Error('请填写目标平台类目。');
  }

  const product = {
    title: requiredText(input.title, 120, '商品标题'),
    categoryPath: input.categoryPath.map((label) => requiredText(label, 60, '类目')),
    merchantCode: requiredText(input.merchantCode, 64, '商家编码'),
    specs: input.specs ?? {},
    price: requiredText(input.price, 24, '价格'),
    stock: input.stock,
  };
  const customInfo = uniqueNames(list(input.customInfo, 20, '自定义信息').map((entry) => ({
    name: requiredText(entry?.name, 60, '信息名称'),
    value: requiredText(entry?.value, 1000, '信息内容'),
  })), '自定义信息');
  if (!/^\d+(?:\.\d{1,2})?$/.test(product.price)) throw new Error('销售价最多保留两位小数。');
  if (!Number.isSafeInteger(product.stock) || product.stock < 0) throw new Error('请输入非负整数库存。');
  if (typeof product.specs !== 'object' || Array.isArray(product.specs)
      || Object.entries(product.specs).some(([name, value]) => !name.trim() || typeof value !== 'string' || !value.trim())) {
    throw new Error('请为每条规格填写名称和内容。');
  }
  return { assetMode, product, customInfo };
}

function assignImageIdentity(manifest, platform, assetMode, imageHashes) {
  const token = digest(JSON.stringify({ base: manifest.merchantCode, assetMode, imageHashes })).slice(0, 12).toUpperCase();
  const prefix = manifest.merchantCode.replace(/[^-a-zA-Z0-9_]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 17) || 'SKU';
  manifest.merchantCode = `${prefix}-${token}`;
  const suffix = ` ${token.slice(0, 10)}`;
  let remaining = (platform === 'doudian' ? 60 : 120) - suffix.length;
  let title = '';
  for (const char of manifest.title) {
    remaining -= platform === 'doudian' && /[^\x00-\x7f]/.test(char) ? 2 : char.length;
    if (remaining < 0) break;
    title += char;
  }
  manifest.title = title.trimEnd() + suffix;
}

export async function prepareDashboardInput(input, data, catalog) {
  const { assetMode, product: manifest, customInfo } = readDashboardFields(input);

  const uploads = [];
  let total = 0;
  function upload(file, label, stem, allowPdf = false) {
    const format = allowPdf ? 'PNG、JPEG 或 PDF' : 'PNG 或 JPEG';
    const encoded = file?.base64;
    if (typeof encoded !== 'string' || !encoded || encoded.length > maxBase64
      || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
      throw new Error(`${label}请选择 10 MB 以内的 ${format}文件。`);
    }
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > maxFileBytes) throw new Error(`${label}单个文件最大支持 10 MB。`);
    total += bytes.length;
    if (total > maxTaskBytes) throw new Error('单个任务的文件合计不能超过 60 MB。');
    const header = bytes.subarray(0, 8).toString('hex');
    const ext = signatures.find(([type, hex]) => (allowPdf || type !== 'pdf') && header.startsWith(hex))?.[0];
    if (!ext) throw new Error(`${label}文件格式无效，请选择 ${format}。`);
    const path = `${stem}.${ext}`;
    const name = requiredText(file.name ?? path.split('/').at(-1), 255, '文件名');
    if (/[\\/\p{Cc}]/u.test(name) || name === '.' || name === '..') throw new Error('文件名包含无效字符。');
    uploads.push({ path, bytes, sha256: digest(bytes) });
    return { name, path };
  }

  const explicitProducts = input.productImages !== undefined;
  const productFiles = explicitProducts ? list(input.productImages, maxSourceImages, '产品图')
    : input.whiteImages === undefined && input.image != null
      ? [input.image] : list(input.whiteImages, maxSourceImages, '白底图');
  const styleFiles = list(input.referenceImages, maxSourceImages, '设计参考图');
  const grouped = explicitProducts || styleFiles.length > 0;
  if (productFiles.length + styleFiles.length > maxSourceImages) {
    throw new Error(`产品图和设计参考图合计最多 ${maxSourceImages} 张。`);
  }
  if (assetMode === 'ready' && styleFiles.length) throw new Error('使用现成素材时无需上传设计参考图。');
  const whiteImages = productFiles.map((file, index) => {
    if (grouped) return upload(file, '产品图', `product-source/${index + 1}`);
    return upload(file, '白底图', productFiles.length === 1 ? 'white' : `white/${index + 1}`);
  });
  const referenceImages = styleFiles.map((file, index) => upload(file, '设计参考图', `design-reference/${index + 1}`));
  const white = whiteImages[0] ?? null;
  const main = list(input.mainImages, 20, '主图').map((file, index) => upload(file, '主图', `main/${index + 1}`));
  const detail = list(input.detailImages, 20, '详情图').map((file, index) => upload(file, '详情图', `detail/${index + 1}`));
  if (assetMode === 'ai' && !white) throw new Error('使用琳琅 AI 出图时请至少上传一张产品图。');
  if (assetMode === 'ai' && (main.length || detail.length)) throw new Error('使用已上传主图和详情图时，请选择「使用现成素材」。');
  if (assetMode === 'ready' && (!main.length || !detail.length)) throw new Error('请至少上传一张主图和一张详情图。');
  if (input.newImageIdentity === true) {
    if (!catalog) throw new Error('请先套用产品目录中的模板。');
    const hashesFor = (directory) => [...new Set(uploads.filter(({ path }) => path.startsWith(directory)).map(({ sha256 }) => sha256))].sort();
    const imageHashes = assetMode === 'ai' ? [hashesFor(grouped ? 'product-source/' : 'white')]
      : [hashesFor('main/'), hashesFor('detail/')];
    assignImageIdentity(manifest, input.platform, assetMode, imageHashes);
  }

  const attachments = uniqueNames(list(input.attachments, 15, '附件类别').map((group, index) => {
    const name = requiredText(group?.name, 60, '附件类别');
    return { name, files: list(group.files, 20, name).map((file, fileIndex) =>
      upload(file, name, `attachments/${index + 1}/${fileIndex + 1}`, true)) };
  }), '附件类别').filter(({ files }) => files.length);

  const metadata = { assetMode, white, main, detail, customInfo, attachments };
  const analysis = readProductAnalysis(input.analysis);
  if (analysis) metadata.analysis = analysis;
  if (grouped) {
    metadata.productImages = whiteImages;
    metadata.referenceImages = referenceImages;
  } else if (whiteImages.length > 1) metadata.whiteImages = whiteImages;
  const key = digest(JSON.stringify({ manifest, metadata, files: uploads.map(({ sha256 }) => sha256), catalogId: catalog?.id }));
  if (catalog) metadata.catalog = catalog;
  if (assetMode === 'ready') {
    manifest.spu = manifest.merchantCode;
    manifest.skus = [{ code: manifest.merchantCode, specs: manifest.specs, price: manifest.price, stock: manifest.stock }];
    manifest.mainImages = main.map(({ path }) => path);
    manifest.detailImages = detail.map(({ path }) => path);
  }
  if (grouped) {
    manifest.productImages = whiteImages.map(({ path }) => path);
    manifest.referenceImages = referenceImages.map(({ path }) => path);
  } else if (whiteImages.length === 1) manifest.whiteImage = white.path;
  else if (whiteImages.length > 1) manifest.whiteImages = whiteImages.map(({ path }) => path);

  const inbox = join(data, 'dashboard-input');
  const folder = join(inbox, key);
  await mkdir(inbox, { recursive: true, mode: 0o700 });
  const staging = await mkdtemp(join(inbox, '.pending-'));
  try {
    const directories = new Set(uploads.filter(({ path }) => path.includes('/'))
      .map(({ path }) => path.slice(0, path.lastIndexOf('/'))));
    await Promise.all([...directories].map((path) => mkdir(join(staging, path), { recursive: true, mode: 0o700 })));
    await Promise.all([
      writeFile(join(staging, 'product.json'), JSON.stringify(manifest), { mode: 0o600 }),
      ...uploads.map(({ path, bytes }) => writeFile(join(staging, path), bytes, { mode: 0o600 })),
    ]);
    const product = assetMode === 'ready' ? await readProduct(staging) : await readSourceProduct(staging);
    try {
      await rename(staging, folder);
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
    }
    const fingerprint = assetMode === 'ai' && !customInfo.length && !attachments.length && !catalog && !analysis
      ? product.fingerprint : key;
    return { folder, title: product.title, merchantCode: manifest.merchantCode, fingerprint, metadata };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
