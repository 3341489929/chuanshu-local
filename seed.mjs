// 演示数据：虚拟客户「白露」（取自 docs/虚构案例-白露-*，不是真人）
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.mjs';

const SRC = path.join(db.ROOT, 'docs');
const id = '2026-12-bailu';
const dir = path.join(db.DATA, 'clients', id);
for (const d of ['', 'book', 'review', 'rounds/r1']) fs.mkdirSync(path.join(dir, d), { recursive: true });

const transcriptSrc = path.join(SRC, '虚构案例-白露-访谈实录-加厚版.md');
if (fs.existsSync(transcriptSrc)) fs.copyFileSync(transcriptSrc, path.join(dir, 'transcript.txt'));

const facts = [
  { id: 'f1', title: '少年时代', note: '演示用事实卡：家里几个孩子，她排第几' },
  { id: 'f2', title: '离乡', note: '演示用事实卡：第一次离开家的年份与原因' },
  { id: 'f3', title: '两间宿舍', note: '演示用事实卡：她反复提到的那两间宿舍' },
  { id: 'f4', title: '工作', note: '演示用事实卡：她做过的工种' },
  { id: 'f5', title: '晚年', note: '演示用事实卡：现在跟谁住、每天做什么' },
];
fs.writeFileSync(path.join(dir, 'facts.json'), JSON.stringify(facts, null, 2), 'utf8');

if (!db.getProject(id)) {
  db.createProject({ id, name: '白露（虚构演示）', stage: 'draft', format_id: 'a4-softcover', template: 'family-oral-history' });
}

const have = db.listAssets(id).map((a) => a.rel_path);
const add = (kind, rel) => {
  if (have.includes(rel)) return;
  const abs = path.join(db.ROOT, rel);
  db.addAsset({ project: id, kind, rel_path: rel, bytes: fs.existsSync(abs) ? fs.statSync(abs).size : 0 });
};
add('transcript', path.relative(db.ROOT, path.join(dir, 'transcript.txt')));
add('fact', path.relative(db.ROOT, path.join(dir, 'facts.json')));

if (db.getProject(id).stage !== 'pending_review') db.setStage(id, 'pending_review', 'system', { note: '演示数据：已写完，等待人工审稿' });

console.log('演示数据就绪：', id, '阶段 =', db.getProject(id).stage, '文件 =', db.listAssets(id).length);
