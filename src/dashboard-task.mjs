import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const [operation, id] = process.argv.slice(2);
if (!['show', 'resume'].includes(operation) || !/^[a-f0-9-]{36}$/.test(id ?? '')) {
  console.error('用法：npm run dashboard:task -- show|resume <任务ID>');
  process.exit(1);
}

const file = fileURLToPath(new URL('../.local/dashboard.sqlite', import.meta.url));
const db = new DatabaseSync(file, { readOnly: operation === 'show', timeout: 5000 });
try {
  if (operation === 'resume') {
    const changed = db.prepare(`
      UPDATE dashboard_jobs SET state='queued', message='继续检查原任务'
      WHERE id=? AND state IN ('failed','handoff','blocked')
    `).run(id);
    if (!changed.changes) throw new Error('只能恢复待处理、受阻或失败任务。');
  }
  const row = db.prepare('SELECT * FROM dashboard_jobs WHERE id=?').get(id);
  if (!row) throw new Error('没有找到该任务。');
  const { target_json, result_json, input_json, ...job } = row;
  console.log(JSON.stringify({
    ...job,
    target: JSON.parse(target_json),
    result: result_json ? JSON.parse(result_json) : null,
    input: input_json ? JSON.parse(input_json) : null,
  }, null, 2));
} finally {
  db.close();
}
