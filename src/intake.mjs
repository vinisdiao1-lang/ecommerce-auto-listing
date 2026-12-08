import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const IMAGE_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif', '.tif', '.tiff',
]);
const filenameOrder = new Intl.Collator('zh-CN', { numeric: true });
export const maxSourceImages = 6;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyText(value, label, { preserveWhitespace = false } = {}) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label}必须是非空文字。`);
  }
  return preserveWhitespace ? value : value.trim();
}

function readTextMap(value, label) {
  if (!isObject(value)) throw new Error(`${label}必须是 JSON 对象。`);

  const entries = Object.entries(value).map(([key, text]) => [
    nonEmptyText(key, `${label}名称`),
    nonEmptyText(text, `${label}「${key}」`),
  ]);
  if (new Set(entries.map(([key]) => key)).size !== entries.length) {
    throw new Error(`${label}包含重复名称。`);
  }
  return Object.fromEntries(entries.sort(([a], [b]) => compareText(a, b)));
}

function compareText(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function readPrice(value, label) {
  const match = typeof value === 'string' && /^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error(`${label}必须是非负的十进制金额字符串，最多两位小数。`);
  const integer = match[1].replace(/^0+(?=\d)/, '');
  const fraction = (match[2] ?? '').padEnd(2, '0');
  return `${integer}.${fraction}`;
}

function readSkus(value) {
  if (!Array.isArray(value) || !value.length) {
    throw new Error('skus 至少需要一条 SKU。');
  }

  const codes = new Set();
  const variants = new Set();
  return value.map((item, index) => {
    const label = `第 ${index + 1} 条 SKU`;
    if (!isObject(item)) throw new Error(`${label}必须是 JSON 对象。`);

    const code = nonEmptyText(item.code, `${label} 编码`);
    const specs = readTextMap(item.specs, `${label} 规格`);
    const price = readPrice(item.price, `${label} 价格`);
    if (!Number.isSafeInteger(item.stock) || item.stock < 0) {
      throw new Error(`${label}库存必须是非负安全整数。`);
    }

    if (codes.has(code)) throw new Error(`重复的 SKU 编码「${code}」。`);
    codes.add(code);
    const variant = JSON.stringify(specs);
    if (variants.has(variant)) throw new Error(`SKU「${code}」的规格组合重复。`);
    variants.add(variant);
    return { code, specs, price, stock: item.stock };
  });
}

function assertWithin(folder, target, label) {
  const relative = path.relative(folder, target);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`${label}指向商品目录之外。`);
  }
}

async function resolveWithin(folder, filename, label) {
  if (path.isAbsolute(filename) || path.win32.isAbsolute(filename)) {
    throw new Error(`${label}必须使用商品目录内的相对路径。`);
  }
  const candidate = path.resolve(folder, filename);
  assertWithin(folder, candidate, label);
  const target = await realpath(candidate);
  assertWithin(folder, target, label);
  return target;
}

async function readManifest(folder) {
  let input;
  try {
    const manifest = await resolveWithin(folder, 'product.json', 'product.json ');
    if (!(await stat(manifest)).isFile()) throw new Error('该路径不是普通文件。');
    input = await readFile(manifest, 'utf8');
  } catch (error) {
    throw new Error(`无法读取商品清单 product.json。${error.message}`, { cause: error });
  }

  let manifest;
  try {
    manifest = JSON.parse(input.replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error('product.json 格式错误，请检查 JSON 语法。', { cause: error });
  }
  if (!isObject(manifest)) throw new Error('product.json 必须包含一个商品对象。');
  return manifest;
}

async function discoverImages(folder, directoryNames, field) {
  const groups = await Promise.all(directoryNames.map(async (name) => {
    let directory;
    try {
      directory = await resolveWithin(folder, name, `${name}目录`);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    if (!(await stat(directory)).isDirectory()) {
      throw new Error(`「${name}」应当是图片目录。`);
    }
    const entries = await readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => !entry.name.startsWith('.')
        && (entry.isFile() || entry.isSymbolicLink())
        && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => entry.name)
      .sort((a, b) => filenameOrder.compare(a, b) || compareText(a, b))
      .map((filename) => path.join(name, filename));
  }));
  const populated = groups.filter((images) => images.length);
  if (populated.length > 1) {
    throw new Error(`「${directoryNames.join('」和「')}」均含图片，请在 ${field} 明确列出文件。`);
  }
  return populated[0] ?? [];
}

async function readImages(folder, value, field, directoryNames) {
  const candidates = value === undefined ? await discoverImages(folder, directoryNames, field) : value;
  if (!Array.isArray(candidates) || !candidates.length) {
    throw new Error(`${field} 需要至少一张图片。请在清单填写相对路径，或放入「${directoryNames.join('」或「')}」目录。`);
  }

  const paths = new Set();
  const images = [];
  for (const candidate of candidates) {
    const filename = nonEmptyText(candidate, `${field} 图片路径`, { preserveWhitespace: true });
    if (!IMAGE_EXTENSIONS.has(path.extname(filename).toLowerCase())) {
      throw new Error(`${field} 不支持图片扩展名「${filename}」。`);
    }

    try {
      const target = await resolveWithin(folder, filename, `图片「${filename}」`);
      if (paths.has(target)) throw new Error('该图片在本组重复。');
      const info = await stat(target);
      if (!info.isFile() || !info.size) throw new Error('该路径需要指向非空普通文件。');

      const hash = createHash('sha256');
      for await (const chunk of createReadStream(target)) hash.update(chunk);
      paths.add(target);
      images.push({ path: target, sha256: hash.digest('hex') });
    } catch (error) {
      throw new Error(`无法读取 ${field} 图片「${filename}」。${error.message}`, { cause: error });
    }
  }
  return images;
}

async function resolveFolder(folder) {
  const suppliedFolder = nonEmptyText(folder, '商品目录', { preserveWhitespace: true });
  try {
    const root = await realpath(suppliedFolder);
    if (!(await stat(root)).isDirectory()) throw new Error('该路径不是目录。');
    return root;
  } catch (error) {
    throw new Error(`无法打开商品目录「${suppliedFolder}」。${error.message}`, { cause: error });
  }
}

function productInfo(manifest) {
  const spu = nonEmptyText(manifest.spu, 'SPU 编码');
  const title = nonEmptyText(manifest.title, '商品标题');
  if (!Array.isArray(manifest.categoryPath) || !manifest.categoryPath.length) {
    throw new Error('categoryPath 需要至少一级类目。');
  }
  const categoryPath = manifest.categoryPath.map((item, index) => nonEmptyText(item, `第 ${index + 1} 级类目`));
  const attributes = readTextMap(manifest.attributes === undefined ? {} : manifest.attributes, '商品属性');
  const skus = readSkus(manifest.skus);
  return { spu, title, categoryPath, attributes, skus };
}

export async function readSourceProduct(folder) {
  const root = await resolveFolder(folder);
  const manifest = await readManifest(root);
  const skus = manifest.skus ?? [{
    code: manifest.merchantCode,
    specs: manifest.specs,
    price: typeof manifest.price === 'number' ? String(manifest.price) : manifest.price,
    stock: manifest.stock,
  }];
  const info = productInfo({
    ...manifest,
    spu: manifest.spu ?? manifest.merchantCode ?? skus?.[0]?.code,
    skus,
  });
  const extensions = new Set(['.png', '.jpg', '.jpeg']);
  const explicitProducts = manifest.productImages !== undefined;
  let files = explicitProducts ? manifest.productImages : manifest.whiteImages;
  if (files === undefined) {
    files = manifest.whiteImage === undefined
      ? (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isFile()
        && !entry.name.startsWith('.') && extensions.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => entry.name)
      : [nonEmptyText(manifest.whiteImage, '白底图路径')];
    if (files.length !== 1) {
      throw new Error('请放一张 PNG 或 JPEG 白底图，或在 whiteImages 中按顺序指定相对路径。');
    }
  }
  const styleFiles = manifest.referenceImages === undefined ? [] : manifest.referenceImages;
  const productLabel = explicitProducts ? '产品图' : '白底图';
  const validImages = (paths) => Array.isArray(paths)
    && paths.every((file) => typeof file === 'string' && extensions.has(path.extname(file).toLowerCase()));
  if (!validImages(files) || !files.length) throw new Error(`请提供至少 1 张 PNG 或 JPEG ${productLabel}。`);
  if (!validImages(styleFiles)) throw new Error('设计参考图须为 PNG 或 JPEG。');
  if (files.length + styleFiles.length > maxSourceImages) {
    throw new Error(`产品图和设计参考图合计最多 ${maxSourceImages} 张。`);
  }
  const whiteImages = await readImages(root, files, productLabel, []);
  const referenceImages = styleFiles.length ? await readImages(root, styleFiles, '设计参考图', []) : [];
  const [whiteImage] = whiteImages;
  const grouped = explicitProducts || referenceImages.length > 0;
  const legacyHash = whiteImages.length === 1
    ? { whiteImage: whiteImage.sha256 }
    : { whiteImages: whiteImages.map(({ sha256 }) => sha256) };
  const hashFields = grouped
    ? {
        productImages: whiteImages.map(({ sha256 }) => sha256),
        referenceImages: referenceImages.map(({ sha256 }) => sha256),
      }
    : legacyHash;
  const fingerprint = createHash('sha256').update(JSON.stringify({ ...info, ...hashFields })).digest('hex');
  return {
    folder: root, ...info, whiteImage, whiteImages, fingerprint,
    analysis: manifest.productAnalysis,
    ...(grouped ? { productImages: whiteImages, referenceImages } : {}),
  };
}

export async function readProduct(folder) {
  const root = await resolveFolder(folder);
  const manifest = await readManifest(root);
  const product = productInfo(manifest);
  const [mainImages, detailImages] = await Promise.all([
    readImages(root, manifest.mainImages, 'mainImages', ['主图', 'main']),
    readImages(root, manifest.detailImages, 'detailImages', ['详情图', 'detail']),
  ]);

  const fingerprint = createHash('sha256').update(JSON.stringify({
    ...product,
    mainImages: mainImages.map((file) => file.sha256),
    detailImages: detailImages.map((file) => file.sha256),
  })).digest('hex');

  return { folder: root, ...product, mainImages, detailImages, fingerprint };
}

export async function readBatch(folder) {
  const root = await resolveFolder(folder);
  const entries = await readdir(root, { withFileTypes: true });
  const directories = entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort((a, b) => filenameOrder.compare(a, b) || compareText(a, b));

  if (!directories.length) throw new Error('批量目录中没有商品子目录。');

  const products = [];
  const failures = [];
  for (const directory of directories) {
    const productFolder = path.join(root, directory);
    try {
      products.push(await readProduct(productFolder));
    } catch (error) {
      failures.push({ folder: productFolder, message: error.message });
    }
  }
  return { products, failures };
}
