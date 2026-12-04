// 本地服务：零依赖。默认只监听 127.0.0.1；设了口令才允许局域网访问。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as db from './db.mjs';
import { closeProject, composeDraft, buildBook, sweep } from './book.mjs';
import { detect as asrDetect, transcribeProject } from './asr.mjs';

const PORT = Number(process.env.PORT || 5180);
const DATA = db.DATA;
const PUB = path.join(import.meta.dirname, 'public');
const CFG = path.join(DATA, 'config.json');

const cfg = () => { try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return {}; } };
const saveCfg = (o) => fs.writeFileSync(CFG, JSON.stringify(o, null, 2));

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
};
const body = (req) => new Promise((resolve) => {
  let b = '';
  req.on('data', (c) => { b += c; if (b.length > 2e6) req.destroy(); });
  req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } });
});

function clientDir(id) { return path.join(DATA, 'clients', id); }
function ensureClientDirs(id) {
  for (const d of ['', 'book', 'review', 'rounds/r1']) fs.mkdirSync(path.join(clientDir(id), d), { recursive: true });
}

function md5(file) {
  try { return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex'); } catch { return null; }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  // 访问控制：设了口令就要求带口令（本机 127.0.0.1 不需要）
  const c = cfg();
  const remote = req.socket.remoteAddress || '';
  const isLocal = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (!isLocal && c.passcode) {
    if (req.headers['x-pass'] !== c.passcode) return json(res, 401, { error: '需要口令（请求头 X-Pass）' });
  }

  try {
    if (p === '/' || p === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(PUB, 'index.html')));
    }

    if (p === '/api/state') {
      return json(res, 200, {
        configured: !!c.apiKey, hasPasscode: !!c.passcode, port: PORT,
        asr: asrDetect(),
        projects: db.listProjects(), events: db.listEvents(null, 12),
      });
    }

    if (p === '/api/config' && req.method === 'POST') {
      const b = await body(req);
      const next = { ...c };
      if (typeof b.apiKey === 'string') next.apiKey = b.apiKey.trim();
      if (typeof b.passcode === 'string') next.passcode = b.passcode.trim();
      saveCfg(next);
      return json(res, 200, { ok: true, configured: !!next.apiKey });
    }

    if (p === '/api/projects' && req.method === 'POST') {
      const b = await body(req);
      if (!b.id || !b.name) return json(res, 400, { error: 'id 与 name 必填' });
      if (db.getProject(b.id)) return json(res, 409, { error: '项目已存在' });
      ensureClientDirs(b.id);
      return json(res, 200, db.createProject({ id: b.id, name: b.name }));
    }

    if (p === '/api/assets' && req.method === 'GET') {
      const id = url.searchParams.get('project');
      if (!id) return json(res, 400, { error: 'project 必填' });
      return json(res, 200, { items: db.listAssets(id) });
    }

    if (p === '/api/assets/export' && req.method === 'POST') {
      const b = await body(req);
      const items = db.listAssets(b.project).filter((a) => a.state === 'normal');
      const out = path.join(DATA, 'exports', `${b.project}-${Date.now()}`);
      fs.mkdirSync(out, { recursive: true });
      const list = [];
      for (const a of items) {
        const dest = path.join(out, a.kind, path.basename(a.rel_path));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        try { fs.copyFileSync(a.path, dest); list.push({ id: a.id, kind: a.kind, file: path.basename(a.rel_path), md5: md5(a.path) }); } catch {}
      }
      fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ project: b.project, at: new Date().toISOString(), files: list }, null, 2));
      db.addEvent({ project: b.project, actor: 'human:operator', action: 'asset_export', payload: { files: list.length, dir: path.relative(db.ROOT, out) } });
      return json(res, 200, { dir: out, files: list.length });
    }

    if (p === '/api/assets/delete' && req.method === 'POST') {
      const b = await body(req);
      const ids = Array.isArray(b.ids) ? b.ids : [];
      if (!ids.length) return json(res, 400, { error: 'ids 必填' });
      const n = b.mode === 'hard' ? db.hardDelete(ids, 'human:operator', b.reason || '') : db.softDelete(ids, 'human:operator', b.reason || '');
      return json(res, 200, { affected: n, mode: b.mode || 'soft' });
    }

    const mReview = p.match(/^\/api\/projects\/([^/]+)\/review$/);
    if (mReview && req.method === 'POST') {
      const id = decodeURIComponent(mReview[1]);
      const b = await body(req);
      const proj = db.getProject(id);
      if (!proj) return json(res, 404, { error: '项目不存在' });
      const reviewer = String(b.reviewer || '').trim();
      if (b.decision === 'approve') {
        if (!reviewer || reviewer.toLowerCase() === 'system') return json(res, 403, { error: '机器不能放行，必须填写审稿人' });
        if (proj.stage !== 'pending_review') return json(res, 409, { error: `当前阶段是 ${proj.stage}，不是待审` });
        db.addReview({ project: id, reviewer, decision: 'approve', notes: b.notes || '', changes: b.changes || [] });
        db.setStage(id, 'approved', 'human:' + reviewer);
        db.setStage(id, 'building');
        const manifest = buildBook(id);
        db.setStage(id, 'delivered');
        return json(res, 200, { stage: 'delivered', manifest });
      }
      if (b.decision === 'reject') {
        if (!b.notes) return json(res, 400, { error: '退回必须写原因' });
        db.addReview({ project: id, reviewer: reviewer || 'operator', decision: 'reject', notes: b.notes, changes: b.changes || [] });
        db.setStage(id, 'draft', 'human:' + (reviewer || 'operator'));
        return json(res, 200, { stage: 'draft' });
      }
      return json(res, 400, { error: 'decision 只能是 approve / reject' });
    }

    if (p === '/api/events') {
      return json(res, 200, { items: db.listEvents(url.searchParams.get('project')) });
    }


    const mClose = p.match(/^\/api\/projects\/([^/]+)\/close$/);
    if (mClose && req.method === 'POST') {
      const id = decodeURIComponent(mClose[1]);
      if (!db.getProject(id)) return json(res, 404, { error: '项目不存在' });
      let r = closeProject(id);
      if (!r.hasTranscript && db.listAssets(id).some((a) => a.kind === 'audio' && a.state === 'normal')) {
        const d = asrDetect();
        if (d.ok) {
          const t = transcribeProject(id);
          if (t.ok) r = closeProject(id);            // 转好了，重新登记
          else r.transcribeError = t.error;
        } else {
          r.transcribeError = d.reason;
        }
      }
      if (!r.hasTranscript) {
        return json(res, 200, { ...r, hint: '音频已登记，但还没转写；把 transcript.txt 放进来，或先配好本机 whisper' });
      }
      return json(res, 200, r);
    }

    const mCompose = p.match(/^\/api\/projects\/([^/]+)\/compose$/);
    if (mCompose && req.method === 'POST') {
      const id = decodeURIComponent(mCompose[1]);
      const b = await body(req);
      try {
        const r = composeDraft(id, Number(b.chapters) || 0);
        return json(res, 200, r);
      } catch (e) {
        return json(res, 400, { error: String(e.message || e) });
      }
    }


    const mTr = p.match(/^\/api\/projects\/([^/]+)\/transcribe$/);
    if (mTr && req.method === 'POST') {
      const id = decodeURIComponent(mTr[1]);
      if (!db.getProject(id)) return json(res, 404, { error: '项目不存在' });
      const d = asrDetect();
      if (!d.ok) return json(res, 400, { error: d.reason, need: 'pip install faster-whisper + ffmpeg' });
      const t = transcribeProject(id);
      if (!t.ok) return json(res, 400, { error: t.error });
      const r = closeProject(id);
      return json(res, 200, { ...t, stage: r.stage });
    }

    if (p === '/api/assets/sweep' && req.method === 'POST') {
      const b = await body(req);
      return json(res, 200, sweep({ apply: !!b.apply }));
    }

    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 500, { error: String(e.message || e) });
  }
});

setInterval(() => {
  try { const r = sweep({ apply: false }); if (r.due) console.log('[sweep] 到期文件', r.due, '个，请在页面点“扫到期”决定'); } catch {}
}, 24 * 3600 * 1000).unref();

server.listen(PORT, '127.0.0.1', () => {
  console.log(`本地成书工作台： http://127.0.0.1:${PORT}`);
  console.log(`数据目录： ${DATA}`);
});
