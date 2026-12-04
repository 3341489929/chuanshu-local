// 成书相关动作：结项、写稿草稿、成书、到期清理。
// 不依赖模型：转写/写稿的质量依赖上游；这里只做「把已有的东西组装成书」。
import fs from 'node:fs';
import path from 'node:path';
import * as db from './db.mjs';

export const clientDir = (id) => path.join(db.DATA, 'clients', id);
export const ensureDirs = (id) => {
  for (const d of ['', 'book', 'review', 'rounds/r1']) fs.mkdirSync(path.join(clientDir(id), d), { recursive: true });
};
const rel = (abs) => path.relative(db.ROOT, abs).replace(/\\/g, '/');
const AUDIO = /\.(wav|mp3|m4a|webm|ogg)$/i;

// ── 结项：把这一场的音频、转写登记进台账
export function closeProject(id) {
  const p = db.getProject(id);
  if (!p) throw new Error('项目不存在');
  ensureDirs(id);
  const dir = clientDir(id);
  const existing = new Set(db.listAssets(id).map((a) => a.rel_path));

  // 1) 音频
  let audio = 0;
  const rounds = path.join(dir, 'rounds');
  if (fs.existsSync(rounds)) {
    for (const r of fs.readdirSync(rounds)) {
      const rd = path.join(rounds, r);
      if (!fs.statSync(rd).isDirectory()) continue;
      for (const f of fs.readdirSync(rd)) {
        if (!AUDIO.test(f)) continue;
        const abs = path.join(rd, f);
        const rp = rel(abs);
        if (existing.has(rp)) continue;
        db.addAsset({ project: id, kind: 'audio', rel_path: rp, bytes: fs.statSync(abs).size });
        audio++;
      }
    }
  }

  // 2) 转写
  const tFile = path.join(dir, 'transcript.txt');
  const hasTranscript = fs.existsSync(tFile) && fs.statSync(tFile).size > 20;
  if (hasTranscript && !existing.has(rel(tFile))) {
    db.addAsset({ project: id, kind: 'transcript', rel_path: rel(tFile), bytes: fs.statSync(tFile).size });
  }

  // 3) 事实卡占位
  const fFile = path.join(dir, 'facts.json');
  if (!fs.existsSync(fFile)) fs.writeFileSync(fFile, '[]', 'utf8');
  if (!existing.has(rel(fFile))) {
    db.addAsset({ project: id, kind: 'fact', rel_path: rel(fFile), bytes: fs.statSync(fFile).size });
  }

  db.setStage(id, hasTranscript ? 'draft' : 'closed', 'system', { audio, hasTranscript });
  return { stage: db.getProject(id).stage, audio, hasTranscript };
}

// ── 写稿草稿：不调模型，把转写切成 N 章，落 review/chapters.md
export function composeDraft(id, chapters = 0) {
  const dir = clientDir(id);
  const tFile = path.join(dir, 'transcript.txt');
  if (!fs.existsSync(tFile)) throw new Error('还没有转写：请把 transcript.txt 放进客户目录');
  const text = fs.readFileSync(tFile, 'utf8');
  const paras = text.split(/\n{2,}/).map((s) => s.trim()).filter((s) => s.length > 1);
  const n = chapters > 0 ? chapters : Math.min(12, Math.max(3, Math.round(paras.length / 3)));
  const per = Math.ceil(paras.length / n) || 1;
  const parts = [];
  for (let i = 0; i < n; i++) {
    const body = paras.slice(i * per, (i + 1) * per).join('\n\n');
    if (!body) continue;
    parts.push(`## 第 ${i + 1} 章\n\n${body}`);
  }
  const out = path.join(dir, 'review', 'chapters.md');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `# ${db.getProject(id).name}\n\n${parts.join('\n\n')}\n`, 'utf8');
  const rp = rel(out);
  if (!db.listAssets(id).some((a) => a.rel_path === rp)) {
    db.addAsset({ project: id, kind: 'other', rel_path: rp, bytes: fs.statSync(out).size });
  }
  db.setStage(id, 'pending_review', 'system', { chapters: parts.length });
  return { chapters: parts.length, file: rp };
}

// ── 成书：出结构 + 清单（真实排版接 book_formats，二期）
export function buildBook(id, opts = {}) {
  const p = db.getProject(id);
  if (!p) throw new Error('项目不存在');
  const dir = clientDir(id);
  ensureDirs(id);
  const factsFile = path.join(dir, 'facts.json');
  let facts = [];
  try { facts = JSON.parse(fs.readFileSync(factsFile, 'utf8')); } catch {}
  const draftFile = path.join(dir, 'review', 'chapters.md');
  const hasDraft = fs.existsSync(draftFile);
  const chapters = hasDraft
    ? [...fs.readFileSync(draftFile, 'utf8').matchAll(/^##\s+(.+)$/gm)].map((m, i) => ({ no: i + 1, title: m[1].trim() }))
    : (facts.length ? facts.map((f, i) => ({ no: i + 1, title: f.title || `第 ${i + 1} 节` })) : [{ no: 1, title: '全文' }]);

  const manifest = {
    project: id, name: p.name,
    format: opts.format || p.format_id || 'a4-softcover',
    template: opts.template || p.template || 'family-oral-history',
    chapters, built_at: new Date().toISOString(),
    note: 'MVP：结构与清单；排版由 book_formats 接管',
  };
  if (opts.dry) return manifest;

  const bookDir = opts.out ? path.resolve(opts.out) : path.join(dir, 'book');
  fs.mkdirSync(bookDir, { recursive: true });
  fs.writeFileSync(path.join(bookDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(path.join(bookDir, 'outline.md'),
    `# ${p.name}\n\n` + chapters.map((c) => `${c.no}. ${c.title}`).join('\n') + '\n', 'utf8');
  const mf = path.join(bookDir, 'manifest.json');
  const rp = rel(mf);
  if (!db.listAssets(id).some((a) => a.rel_path === rp)) {
    db.addAsset({ project: id, kind: 'book', rel_path: rp, bytes: fs.statSync(mf).size });
  }
  db.addEvent({ project: id, actor: 'system', action: 'build', payload: { chapters: chapters.length, dir: rel(bookDir) } });
  return manifest;
}

// ── 到期清理：默认只报告；apply=true 才软删
export function sweep({ apply = false, today = new Date() } = {}) {
  const iso = today.toISOString().slice(0, 10);
  // 先处理冷静期满的：软删满 7 天 -> 真删
  const cutoff = new Date(today.getTime() - 7 * 86400000).toISOString().replace('T', ' ').slice(0, 19);
  const matured = db.default.prepare("SELECT * FROM assets WHERE state='pending_delete' AND deleted_at IS NOT NULL AND deleted_at <= ?").all(cutoff);
  let purged = 0;
  if (matured.length) {
    if (apply) purged = db.hardDelete(matured.map((x) => x.id), 'system', '冷静期满，自动删除');
    else purged = -matured.length;   // 负数=待处理数量
  }
  const rows = db.default.prepare("SELECT * FROM assets WHERE state='normal' AND keep_until IS NOT NULL AND keep_until <= ?").all(iso);
  const list = rows.map((r) => ({ id: r.id, project: r.project_id, kind: r.kind, file: path.basename(r.rel_path), keep_until: r.keep_until }));
  let affected = 0;
  if (apply && list.length) {
    affected = db.softDelete(list.map((x) => x.id), 'system', '到期自动清理');
  }
  return { today: iso, due: list.length, affected, purged, items: list };
}
