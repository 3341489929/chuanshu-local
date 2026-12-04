// 自检：不依赖浏览器，验证「台账 → 软删 → 硬删」这条链。
// 跑法：node app/selftest.mjs
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.mjs';

const id = '_selftest';
const dir = path.join(db.DATA, 'clients', id);
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'probe.txt');
fs.writeFileSync(file, 'probe');

if (!db.getProject(id)) db.createProject({ id, name: '自检用' });
const aid = db.addAsset({ project: id, kind: 'other', rel_path: path.relative(db.ROOT, file), bytes: 5 });

const s1 = db.listAssets(id).find((a) => a.id === aid).state;
const n1 = db.softDelete([aid], 'human:selftest', '自检');
const s2 = db.listAssets(id).find((a) => a.id === aid).state;
const existsAfterSoft = fs.existsSync(file);
const n2 = db.hardDelete([aid], 'human:selftest', '自检');
const existsAfterHard = fs.existsSync(file);
const s3 = db.listAssets(id).find((a) => a.id === aid).state;

// 清掉自检项目，别留在界面里
db.default.prepare('DELETE FROM assets WHERE project_id=?').run(id);
db.default.prepare('DELETE FROM events WHERE project_id=?').run(id);
db.default.prepare('DELETE FROM projects WHERE id=?').run(id);
fs.rmSync(dir, { recursive: true, force: true });

const ok = s1 === 'normal' && s2 === 'pending_delete' && existsAfterSoft && !existsAfterHard && s3 === 'deleted' && n1 === 1 && n2 === 1;
console.log(JSON.stringify({ s1, s2, s3, existsAfterSoft, existsAfterHard, n1, n2, pass: ok }, null, 2));
process.exit(ok ? 0 : 1);
