import { parseArgs } from 'node:util';
import {
  KttAutoStore,
  initKttProductFolder,
  readBoundKttShop,
  runKttAutoBatch,
  runKttAutoProduct,
} from './ktt-auto-listing.mjs';

const help = `快团团自动上架系统（商品库入库 → 小红书图文 → 保存预览 → 回读核验，不自动发布）

用法：
  npm run ktt:auto -- run <商品目录> [--dry-run] [--no-preview] [--shop <店铺名>] [--force]
  npm run ktt:auto -- batch <批量目录> [--dry-run] [--no-preview] [--max-retries 1] [--shop <店铺名>]
  npm run ktt:auto -- init <原始图片目录> --price <价格> [--out <输出目录>] [--spu <SPU>] [--title <标题>] [--category "女装/女士精品>毛衣/针织衫>毛衣/针织衫"] [--colors 藏青色] [--sizes S,M,L] [--stock 50]
  npm run ktt:auto -- status [--shop <店铺名>]
`;

const [command, ...rest] = process.argv.slice(2);
if (!command || ['--help', '-h', 'help'].includes(command)) {
  console.log(help);
  process.exit(0);
}

try {
  if (command === 'status') {
    const { values } = parseArgs({ args: rest, options: { shop: { type: 'string' } }, allowPositionals: true });
    const bound = await readBoundKttShop();
    const store = new KttAutoStore();
    try {
      const records = store.list(values.shop);
      console.log(JSON.stringify({ ok: true, bound, total: records.length, records }, null, 2));
    } finally {
      store.close();
    }
  } else if (command === 'init') {
    const { positionals, values } = parseArgs({
      args: rest,
      options: {
        price: { type: 'string' },
        out: { type: 'string' },
        spu: { type: 'string' },
        title: { type: 'string' },
        category: { type: 'string' },
        colors: { type: 'string' },
        sizes: { type: 'string' },
        stock: { type: 'string' },
      },
      allowPositionals: true,
    });
    if (positionals.length !== 1 || !values.price) {
      throw new Error('用法：npm run ktt:auto -- init <原始图片目录> --price <价格>');
    }
    const result = await initKttProductFolder({
      sourceDir: positionals[0],
      outDir: values.out,
      price: values.price,
      spu: values.spu,
      title: values.title,
      categoryPath: values.category ? values.category.split('>').map((s) => s.trim()).filter(Boolean) : undefined,
      colors: values.colors ? values.colors.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      sizes: values.sizes ? values.sizes.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      stock: values.stock ? Number(values.stock) : 50,
    });
    console.log(JSON.stringify({ ok: true, state: 'initialized', ...result }, null, 2));
  } else if (command === 'run') {
    const { positionals, values } = parseArgs({
      args: rest,
      options: {
        'dry-run': { type: 'boolean', default: false },
        'no-preview': { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        shop: { type: 'string' },
        space: { type: 'string' },
        page: { type: 'string' },
      },
      allowPositionals: true,
    });
    if (positionals.length !== 1) throw new Error('请指定一个商品目录路径。');
    const result = await runKttAutoProduct({
      folder: positionals[0],
      args: { shop: values.shop, space: values.space, page: values.page },
      dryRun: values['dry-run'],
      savePreview: !values['no-preview'],
      force: values.force,
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = result.state === 'manual' ? 2 : 1;
  } else if (command === 'batch') {
    const { positionals, values } = parseArgs({
      args: rest,
      options: {
        'dry-run': { type: 'boolean', default: false },
        'no-preview': { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        'max-retries': { type: 'string', default: '1' },
        shop: { type: 'string' },
        space: { type: 'string' },
        page: { type: 'string' },
      },
      allowPositionals: true,
    });
    if (positionals.length !== 1) throw new Error('请指定包含多个商品子目录的批量目录路径。');
    const result = await runKttAutoBatch({
      batchDir: positionals[0],
      args: { shop: values.shop, space: values.space, page: values.page },
      dryRun: values['dry-run'],
      savePreview: !values['no-preview'],
      maxRetries: Number(values['max-retries'] ?? 1),
      force: values.force,
    });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = result.state === 'manual' ? 2 : 1;
  } else {
    throw new Error(`未知命令「${command}」，运行 --help 查看用法。`);
  }
} catch (error) {
  console.error(JSON.stringify({ ok: false, state: 'failed', error: String(error?.message || error) }));
  process.exitCode = 1;
}
