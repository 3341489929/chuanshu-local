// 本地数据层：四张表 + 常用读写。零依赖，Node ≥22.13 自带 node:sqlite。
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const APP = import.meta.dirname;
export const ROOT = path.resolve(APP, '..');
export const DATA = path.join(APP, 'data');
fs.mkdirSync(DATA, { recursive: true });

const db = new DatabaseSync(path.join(DATA, 'app.db'));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'interview',
  format_id TEXT, template TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, kind TEXT NOT NULL,
  rel_path TEXT NOT NULL, bytes INTEGER DEFAULT 0, md5 TEXT,
  state TEXT NOT NULL DEFAULT 'normal', keep_until TEXT,
  created_at TEXT NOT NULL, deleted_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, asset_id TEXT,
  actor TEXT NOT NULL, action TEXT NOT NULL, from_state TEXT, to_state TEXT,
  payload TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL,
  reviewer TEXT NOT NULL, decision TEXT NOT NULL, notes TEXT, changes TEXT, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_assets ON assets(project_id, kind, state);
`);

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const uid = (p) => p + '-' + Math.random().toString(36).slice(2, 10);

export function addEvent({ project = null, asset = null, actor, action, from = null, to = null, payload = null }) {
  db.prepare('INSERT INTO events (project_id,asset_id,actor,action,from_state,to_state,payload,at) VALUES (?,?,?,?,?,?,?,?)')
    .run(project, asset, actor, action, from, to, payload ? JSON.stringify(payload) : null, now());
}

export function createProject({ id, name, stage = 'interview', format_id = null, template = null }) {
  const t = now();
  db.prepare('INSERT INTO projects (id,name,stage,format_id,template,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, name, stage, format_id, template, t, t);
  addEvent({ project: id, actor: 'system', action: 'stage_change', to: stage });
  return getProject(id);
}

export function getProject(id) {
  return db.prepare('SELECT * FROM projects WHERE id=?').get(id) || null;
}

export function listProjects() {
  return db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM assets a WHERE a.project_id=p.id AND a.state='normal') AS files
                     FROM projects p ORDER BY p.updated_at DESC`).all();
}

export function setStage(id, to, actor = 'system', payload = null) {
  const p = getProject(id);
  if (!p) throw new Error('项目不存在');
  db.prepare('UPDATE projects SET stage=?, updated_at=? WHERE id=?').run(to, now(), id);
  addEvent({ project: id, actor, action: 'stage_change', from: p.stage, to, payload });
  return getProject(id);
}

export function addAsset({ project, kind, rel_path, bytes = 0, md5 = null, keepUntil = null, note = null }) {
  const id = uid(kind);
  db.prepare('INSERT INTO assets (id,project_id,kind,rel_path,bytes,md5,state,keep_until,created_at,note) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, project, kind, rel_path, bytes, md5, 'normal', keepUntil, now(), note);
  return id;
}

export function listAssets(project, kind = null) {
  const sql = kind
    ? 'SELECT * FROM assets WHERE project_id=? AND kind=? ORDER BY created_at DESC'
    : 'SELECT * FROM assets WHERE project_id=? ORDER BY kind, created_at DESC';
  const rows = kind ? db.prepare(sql).all(project, kind) : db.prepare(sql).all(project);
  return rows.map((r) => ({ ...r, path: path.join(ROOT, r.rel_path) }));
}

export function softDelete(ids, actor, reason = '') {
  let n = 0;
  for (const id of ids) {
    const r = db.prepare("SELECT * FROM assets WHERE id=? AND state='normal'").get(id);
    if (!r) continue;
    db.prepare("UPDATE assets SET state='pending_delete', deleted_at=?, note=? WHERE id=?").run(now(), reason || '待删', id);
    addEvent({ project: r.project_id, asset: id, actor, action: 'asset_delete', from: 'normal', to: 'pending_delete', payload: { reason } });
    n++;
  }
  return n;
}

export function hardDelete(ids, actor, reason = '') {
  let n = 0;
  for (const id of ids) {
    const r = db.prepare('SELECT * FROM assets WHERE id=?').get(id);
    if (!r || r.state === 'deleted') continue;
    try { fs.rmSync(path.join(ROOT, r.rel_path), { force: true }); } catch {}
    db.prepare("UPDATE assets SET state='deleted', deleted_at=? WHERE id=?").run(now(), id);
    addEvent({ project: r.project_id, asset: id, actor, action: 'asset_delete', from: r.state, to: 'deleted', payload: { reason } });
    n++;
  }
  return n;
}

export function addReview({ project, reviewer, decision, notes = '', changes = [] }) {
  db.prepare('INSERT INTO reviews (project_id,reviewer,decision,notes,changes,at) VALUES (?,?,?,?,?,?)')
    .run(project, reviewer, decision, notes, JSON.stringify(changes), now());
  addEvent({ project, actor: 'human:' + reviewer, action: 'review', to: decision, payload: { notes } });
}

export function listEvents(project = null, limit = 20) {
  const rows = project
    ? db.prepare('SELECT * FROM events WHERE project_id=? ORDER BY id DESC LIMIT ?').all(project, limit)
    : db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(limit);
  return rows;
}

export default db;
