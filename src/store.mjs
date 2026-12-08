import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const TIMESTAMP = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS products (
    spu TEXT PRIMARY KEY,
    fingerprint TEXT NOT NULL,
    product_json TEXT NOT NULL CHECK (json_valid(product_json))
  ) STRICT;

  CREATE TABLE IF NOT EXISTS records (
    spu TEXT NOT NULL REFERENCES products(spu),
    scope TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('started', 'paused', 'verified')),
    remote_id TEXT,
    reason TEXT,
    detail TEXT,
    evidence_json TEXT CHECK (evidence_json IS NULL OR json_valid(evidence_json)),
    created_at TEXT NOT NULL DEFAULT (${TIMESTAMP}),
    updated_at TEXT NOT NULL DEFAULT (${TIMESTAMP}),
    PRIMARY KEY (spu, scope),
    UNIQUE (scope, remote_id),
    CHECK ((state = 'verified' AND remote_id IS NOT NULL AND evidence_json IS NOT NULL)
      OR (state <> 'verified' AND remote_id IS NULL AND evidence_json IS NULL)),
    CHECK ((state = 'paused' AND reason IS NOT NULL)
      OR (state <> 'paused' AND reason IS NULL AND detail IS NULL))
  ) STRICT;

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    spu TEXT NOT NULL,
    scope TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('started', 'paused', 'verified')),
    metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
    created_at TEXT NOT NULL DEFAULT (${TIMESTAMP}),
    FOREIGN KEY (spu, scope) REFERENCES records(spu, scope)
  ) STRICT;

  CREATE INDEX IF NOT EXISTS events_by_spu ON events(spu, id);
`;

function requiredText(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field}必须是非空文字。`);
  }
  return value.trim();
}

function recordKey({ stage = 'draft', spu, scope }) {
  if (stage !== 'draft') throw new Error('当前流程仅支持抖店草稿。');
  return [requiredText(spu, 'SPU 编码'), requiredText(scope, '店铺标识')];
}

function readEvidence(value) {
  if (typeof value === 'string') return requiredText(value, '回读证据');
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const serialized = JSON.stringify(value);
    const stored = serialized && JSON.parse(serialized);
    if (stored && typeof stored === 'object' && !Array.isArray(stored) && Object.keys(stored).length) {
      return stored;
    }
  }
  throw new Error('回读证据必须是非空文字或非空 JSON 对象。');
}

function toRecord(row) {
  return {
    stage: 'draft',
    spu: row.spu,
    scope: row.scope,
    state: row.state,
    remoteId: row.remote_id,
    reason: row.reason,
    detail: row.detail,
    evidence: row.evidence_json === null ? null : JSON.parse(row.evidence_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toEvent(row) {
  return {
    id: row.id,
    stage: 'draft',
    spu: row.spu,
    scope: row.scope,
    state: row.state,
    metadata: JSON.parse(row.metadata_json),
    createdAt: row.created_at,
  };
}

export class ListingStore {
  #db;

  constructor(dbPath, { readOnly = false } = {}) {
    if (!readOnly && dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    this.#db = new DatabaseSync(dbPath, { timeout: 5000, readOnly });
    if (readOnly) return;
    try {
      this.#db.exec('PRAGMA journal_mode = WAL');
      this.#transaction(() => this.#db.exec(SCHEMA), true);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close() {
    this.#db.close();
  }

  #transaction(work, write = false) {
    this.#db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = work();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #getRecord(key) {
    return this.#db.prepare('SELECT * FROM records WHERE spu = ? AND scope = ?')
      .get(...key);
  }

  findDraftsForSkus(scope, codes) {
    const matched = this.#db.prepare(`
      SELECT DISTINCT records.* FROM records
      JOIN products USING (spu)
      JOIN json_each(products.product_json, '$.skus') AS skus
      WHERE records.scope = ?
        AND json_extract(skus.value, '$.code') IN (SELECT value FROM json_each(?))
    `).all(requiredText(scope, '店铺标识'), JSON.stringify(codes));
    return matched.map(toRecord);
  }

  #requireRecord(key) {
    const row = this.#getRecord(key);
    if (!row) throw new Error('该商品在此店铺的草稿流程尚未开始。');
    return row;
  }

  #event(key, state, metadata) {
    this.#db.prepare(`
      INSERT INTO events (spu, scope, state, metadata_json) VALUES (?, ?, ?, ?)
    `).run(...key, state, JSON.stringify(metadata));
  }

  register(product) {
    const spu = requiredText(product.spu, 'SPU 编码');
    const fingerprint = requiredText(product.fingerprint, '素材指纹');
    const title = requiredText(product.title, '商品标题');
    const folder = requiredText(product.folder, '素材目录');
    const productJson = JSON.stringify({ ...product, spu, fingerprint, title, folder });

    return this.#transaction(() => {
      const current = this.#db.prepare('SELECT * FROM products WHERE spu = ?').get(spu);
      if (current?.fingerprint === fingerprint) {
        return { outcome: 'unchanged', product: JSON.parse(current.product_json) };
      }
      if (current && this.#db.prepare('SELECT 1 FROM records WHERE spu = ? LIMIT 1').get(spu)) {
        throw new Error(`商品「${spu}」已开始上架流程，素材指纹发生变化，请先核对原任务。`);
      }

      this.#db.prepare(`
        INSERT INTO products (spu, fingerprint, product_json) VALUES (?, ?, ?)
        ON CONFLICT (spu) DO UPDATE SET
          fingerprint = excluded.fingerprint, product_json = excluded.product_json
      `).run(spu, fingerprint, productJson);
      return { outcome: current ? 'updated' : 'registered', product: JSON.parse(productJson) };
    }, true);
  }

  show(spu) {
    const code = requiredText(spu, 'SPU 编码');
    return this.#transaction(() => {
      const row = this.#db.prepare('SELECT product_json FROM products WHERE spu = ?').get(code);
      if (!row) return null;

      const records = this.#db.prepare(`
        SELECT * FROM records WHERE spu = ? ORDER BY created_at, scope
      `).all(code).map(toRecord);
      const events = this.#db.prepare('SELECT * FROM events WHERE spu = ? ORDER BY id')
        .all(code).map(toEvent);
      return { product: JSON.parse(row.product_json), records, events };
    });
  }

  status() {
    return this.#transaction(() => {
      const records = this.#db.prepare(`
        SELECT * FROM records ORDER BY created_at, spu, scope
      `).all().map(toRecord);
      const unstarted = this.#db.prepare(`
        SELECT product_json FROM products
        WHERE NOT EXISTS (SELECT 1 FROM records WHERE records.spu = products.spu)
        ORDER BY spu
      `).all().map(({ product_json: json }) => {
        const { spu, title, folder, fingerprint } = JSON.parse(json);
        return { spu, title, folder, fingerprint };
      });
      return { records, unstarted };
    });
  }

  begin(input) {
    const key = recordKey(input);
    const [spu] = key;
    const fingerprint = input.fingerprint === undefined
      ? undefined
      : requiredText(input.fingerprint, '素材指纹');

    return this.#transaction(() => {
      const product = this.#db.prepare('SELECT fingerprint, product_json FROM products WHERE spu = ?').get(spu);
      if (!product) throw new Error(`请先导入商品「${spu}」。`);
      if (fingerprint !== undefined && product.fingerprint !== fingerprint) {
        throw new Error('登记素材已变动，请重新读取商品资料。');
      }
      const existing = this.#getRecord(key);
      if (existing) {
        throw new Error(`该店铺已有草稿流程记录（${existing.state}），请先查询状态并核对平台结果。`);
      }
      const codes = (JSON.parse(product.product_json).skus ?? []).map((sku) => sku.code);
      if (this.findDraftsForSkus(key[1], codes).length) {
        throw new Error('同一店铺已有这个商家 SKU 编码的草稿操作记录，请先核对现有商品。');
      }

      this.#db.prepare(`
        INSERT INTO records (spu, scope, state) VALUES (?, ?, 'started')
      `).run(...key);
      this.#event(key, 'started', { fingerprint: product.fingerprint });
      return toRecord(this.#requireRecord(key));
    }, true);
  }

  pause(input) {
    const key = recordKey(input);
    const reason = requiredText(input.reason, '暂停原因');
    const detail = input.detail == null ? null : requiredText(input.detail, '暂停详情');

    return this.#transaction(() => {
      const current = this.#requireRecord(key);
      if (current.state === 'verified') throw new Error('该阶段已经回读核验。');

      this.#db.prepare(`
        UPDATE records SET state = 'paused', reason = ?, detail = ?, updated_at = ${TIMESTAMP}
        WHERE spu = ? AND scope = ?
      `).run(reason, detail, ...key);
      this.#event(key, 'paused', { reason, detail });
      return toRecord(this.#requireRecord(key));
    }, true);
  }

  verify(input) {
    const key = recordKey(input);
    const [, scope] = key;
    const remoteId = requiredText(input.remoteId, '平台记录 ID');
    const evidence = readEvidence(input.evidence);

    return this.#transaction(() => {
      const current = this.#requireRecord(key);
      if (current.state === 'verified') {
        if (current.remote_id === remoteId) return toRecord(current);
        throw new Error('该阶段已绑定其他平台记录 ID。');
      }

      const owner = this.#db.prepare(`
        SELECT spu FROM records WHERE scope = ? AND remote_id = ?
      `).get(scope, remoteId);
      if (owner) throw new Error(`该平台记录 ID 已绑定商品「${owner.spu}」。`);

      this.#db.prepare(`
        UPDATE records SET state = 'verified', remote_id = ?, evidence_json = ?,
          reason = NULL, detail = NULL, updated_at = ${TIMESTAMP}
        WHERE spu = ? AND scope = ?
      `).run(remoteId, JSON.stringify(evidence), ...key);
      this.#event(key, 'verified', { remoteId, evidence });
      return toRecord(this.#requireRecord(key));
    }, true);
  }
}
