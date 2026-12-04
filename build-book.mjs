// 命令行成书：换客户不改代码。
//   node app/build-book.mjs --project 2026-12-bailu --dry
//   node app/build-book.mjs --project 2026-12-bailu --format a4-hardcover --template family-oral-history
//   node app/build-book.mjs --project X --out D:\tmp\book-x
import * as db from './db.mjs';
import { buildBook } from './book.mjs';

const argv = process.argv.slice(2);
const opt = (n, d = '') => (argv.includes(n) ? String(argv[argv.indexOf(n) + 1] ?? d) : d);
const flag = (n) => argv.includes(n);

const project = opt('--project');
if (!project) {
  console.error('用法：node app/build-book.mjs --project <id> [--format <id>] [--template <name>] [--out <dir>] [--dry]');
  console.error('可用项目：' + (db.listProjects().map((p) => p.id).join(', ') || '（无）'));
  process.exit(1);
}
if (!db.getProject(project)) {
  console.error('项目不存在：' + project);
  process.exit(1);
}

const manifest = buildBook(project, {
  format: opt('--format'),
  template: opt('--template'),
  out: opt('--out'),
  dry: flag('--dry'),
});

console.log(JSON.stringify(manifest, null, 2));
console.log(flag('--dry') ? '\n（--dry：只出结构，没写文件）' : '\n已写入 book/manifest.json 与 outline.md');
