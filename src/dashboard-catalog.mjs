import { randomUUID } from 'node:crypto';
import { readDashboardFields, requiredText } from './dashboard-intake.mjs';

export function createCatalog(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dashboard_catalog (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      fields_json TEXT NOT NULL CHECK (json_valid(fields_json)),
      updated_at TEXT NOT NULL,
      UNIQUE(category, name)
    ) STRICT;
  `);
  const find = db.prepare('SELECT id, category, name, fields_json FROM dashboard_catalog WHERE id=?');
  const list = db.prepare('SELECT id, category, name, fields_json FROM dashboard_catalog ORDER BY category, name');
  const insert = db.prepare('INSERT INTO dashboard_catalog VALUES (?, ?, ?, ?, ?)');
  const update = db.prepare('UPDATE dashboard_catalog SET category=?, name=?, fields_json=?, updated_at=? WHERE id=?');
  function entry(row) {
    if (!row) return null;
    return { id: row.id, category: row.category, name: row.name, fields: JSON.parse(row.fields_json) };
  }
  return {
    get: (id) => entry(find.get(id)),
    list: () => list.all().map(entry),
    save(input, id) {
      const category = requiredText(input?.category, 60, '目录分类');
      const name = requiredText(input.name, 80, '模板名称');
      const fields = input.fields ?? {};
      if (!['doudian', 'ktt'].includes(fields.platform)) throw new Error('请选择一个目标平台。');
      const { product, assetMode, customInfo } = readDashboardFields(fields);
      const groups = fields.attachmentCategories ?? [];
      if (!Array.isArray(groups) || groups.length > 10) throw new Error('最多保存 10 个自定义附件类别。');
      const attachmentCategories = [...new Set(groups.map((group) => requiredText(group, 60, '附件类别')))];
      const saved = JSON.stringify({ ...product, assetMode, customInfo, platform: fields.platform, attachmentCategories });
      const time = new Date().toISOString();
      const templateId = id ?? randomUUID();
      try {
        if (id) {
          if (!update.run(category, name, saved, time, id).changes) throw new Error('找不到要更新的商品模板。');
        } else {
          insert.run(templateId, category, name, saved, time);
        }
      } catch (error) {
        if (error.errcode === 2067) throw new Error('该目录已有同名模板，请改名或选择更新原模板。');
        throw error;
      }
      return entry(find.get(templateId));
    },
  };
}
