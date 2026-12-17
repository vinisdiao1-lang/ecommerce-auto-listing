import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  kttFlexibleLibraryInput,
  kttLibraryInput,
  readKttLibraryProduct,
  readKttLibraryProductFlexible,
  saveKttLibraryProduct,
  saveKttLibraryProductFlexible,
} from './ego-ktt-library.mjs';

const databasePath = fileURLToPath(new URL('../.local/listing.sqlite', import.meta.url));

export async function registerKttLibraryProduct({ product, args, flexible = false }) {
  const { code } = flexible ? kttFlexibleLibraryInput(product) : kttLibraryInput(product);
  const saveFn = flexible ? saveKttLibraryProductFlexible : saveKttLibraryProduct;
  const readFn = flexible ? readKttLibraryProductFlexible : readKttLibraryProduct;
  const shop = args.shop?.trim();
  if (!shop) throw new Error('需要指定已授权的快团团店铺。');
  const db = new DatabaseSync(databasePath, { timeout: 5000 });
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ktt_library_runs (
        shop TEXT NOT NULL,
        code TEXT NOT NULL,
        title TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('save-intent','library-verified')),
        evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (shop, code)
      ) STRICT;
    `);
    const existing = db.prepare('SELECT * FROM ktt_library_runs WHERE shop=? AND code=?').get(shop, code);
    const input = { shop, space: args.space, pageLabel: args.page, product };
    function verified(saved, prepared) {
      const evidence = { materialId: saved.materialId, beforeSave: prepared, readback: saved.evidence };
      db.prepare(`UPDATE ktt_library_runs SET state='library-verified',evidence_json=?,updated_at=?
        WHERE shop=? AND code=? AND state='save-intent'`)
        .run(JSON.stringify(evidence), new Date().toISOString(), shop, code);
      return { state: 'library-verified', code, materialId: saved.materialId, evidence };
    }
    if (existing) {
      if (existing.fingerprint !== product.fingerprint) {
        return { state: 'manual', reason: 'KTT_EXISTING_RECORD', detailMessage: '此快团团编码已有记录，请先回查原商品。' };
      }
      const evidence = JSON.parse(existing.evidence_json);
      if (existing.state === 'save-intent') {
        return verified(await readFn(input), evidence);
      }
      return { state: 'library-verified', reused: true, code, materialId: evidence.materialId, evidence };
    }
    let prepared;
    const saved = await saveFn({
      ...input,
      onSave(evidence) {
        db.prepare(`INSERT INTO ktt_library_runs (shop,code,title,fingerprint,state,evidence_json,updated_at)
          VALUES (?,?,?,?,'save-intent',?,?)`)
          .run(shop, code, product.title, product.fingerprint, JSON.stringify(evidence), new Date().toISOString());
        prepared = evidence;
      },
    });
    if (saved.state !== 'library-verified') {
      return { state: 'manual', reason: 'KTT_LIBRARY_READBACK_REQUIRED', detailMessage: '已返回商品库，仍需核对保存的商品及 SKU。' };
    }
    return verified(saved, prepared);
  } finally {
    db.close();
  }
}
