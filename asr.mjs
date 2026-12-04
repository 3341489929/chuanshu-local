// 转写：默认调本机 faster-whisper（开源用户自己装）。没有也可以——手动放 transcript.txt。
// 设计原则：转写是「可选依赖」，缺了不影响其它功能。
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as db from './db.mjs';

const TOOL = path.join(import.meta.dirname, 'tools', 'asr.py');
const cache = { key: '', at: 0, val: null };

function cfg() {
  try { return JSON.parse(fs.readFileSync(path.join(db.DATA, 'config.json'), 'utf8')); } catch { return {}; }
}

export function detect() {
  const c = cfg().asr || {};
  const python = c.python || process.env.ASR_PYTHON || 'python';
  const ffmpeg = c.ffmpeg || process.env.FFMPEG || 'ffmpeg';
  if (!fs.existsSync(TOOL)) return { ok: false, reason: '缺少 tools/asr.py', python, ffmpeg };

  // import faster_whisper 要一两秒；第一次的结果缓存 60 秒，别让页面每次刷新都等
  const stamp = JSON.stringify([python, ffmpeg, fs.statSync(TOOL).mtimeMs]);
  if (cache.key === stamp && Date.now() - cache.at < 60000) return cache.val;

  const py = spawnSync(python, ['-c', 'import faster_whisper, sys; print("ok")'], { encoding: 'utf8', timeout: 20000 });
  if (py.status !== 0) {
    const val = { ok: false, python, ffmpeg, reason: '这台机器没有 faster-whisper（pip install faster-whisper）' };
    cache.key = stamp; cache.at = Date.now(); cache.val = val;
    return val;
  }
  const ff = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8', timeout: 10000 });
  const val = {
    ok: true, python, ffmpeg: ff.status === 0 ? ffmpeg : null,
    reason: ff.status === 0 ? '' : '没有 ffmpeg：只能转 wav，其它格式请先转 wav',
  };
  cache.key = stamp; cache.at = Date.now(); cache.val = val;
  return val;
}

function toWav(input, outDir, ffmpeg) {
  if (/\.wav$/i.test(input)) return input;
  if (!ffmpeg) return null;
  const wav = path.join(outDir, path.basename(input).replace(/\.[^.]+$/, '') + '.16k.wav');
  const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], { timeout: 10 * 60 * 1000 });
  return r.status === 0 && fs.existsSync(wav) ? wav : null;
}

// 转一段音频；成功返回 { ok, text, files }，失败返回 { ok:false, error }
export function transcribeFile(file, outDir, opts = {}) {
  const d = detect();
  if (!d.ok) return { ok: false, error: d.reason };
  fs.mkdirSync(outDir, { recursive: true });
  const wav = toWav(file, outDir, d.ffmpeg);
  if (!wav) return { ok: false, error: '需要 ffmpeg 先把音频转成 16k wav' };

  const args = [TOOL, wav, '--out', outDir,
    '--model', opts.model || cfg().asr?.model || 'medium',
    '--threads', String(opts.threads || cfg().asr?.threads || 2),
    '--beam', String(opts.beam || cfg().asr?.beam || 1)];
  const r = spawnSync(d.python, args, { encoding: 'utf8', timeout: 60 * 60 * 1000 });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`;
  let j = null;
  for (const line of out.split(/\r?\n/).reverse()) {
    const t = line.trim();
    if (t.startsWith('{')) { try { j = JSON.parse(t); break; } catch {} }
  }
  if (!j || !j.ok) return { ok: false, error: (j && j.error) || out.slice(-300) || '转写失败' };
  let text = j.text || '';
  if (!text && j.txt && fs.existsSync(j.txt)) text = fs.readFileSync(j.txt, 'utf8');
  return { ok: true, text, files: { txt: j.txt, srt: j.srt, json: j.json }, chars: j.chars };
}

// 给一个项目做全量转写：把所有没转过的音频转成 transcript.txt
export function transcribeProject(id, opts = {}) {
  const dir = path.join(db.DATA, 'clients', id);
  const audio = db.listAssets(id).filter((a) => a.kind === 'audio' && a.state === 'normal');
  if (!audio.length) return { ok: false, error: '这个客户还没有音频' };

  const parts = [];
  for (const a of audio) {
    const r = transcribeFile(a.path, path.join(dir, 'asr'), opts);
    if (!r.ok) return { ok: false, error: `${path.basename(a.rel_path)}：${r.error}` };
    parts.push(r.text.trim());
  }
  const text = parts.filter(Boolean).join('\n\n');
  if (!text) return { ok: false, error: '转写结果为空（可能没人声）' };

  const out = path.join(dir, 'transcript.txt');
  fs.writeFileSync(out, text + '\n', 'utf8');
  const rp = path.relative(db.ROOT, out).replace(/\\/g, '/');
  if (!db.listAssets(id).some((x) => x.rel_path === rp)) {
    db.addAsset({ project: id, kind: 'transcript', rel_path: rp, bytes: fs.statSync(out).size });
  }
  db.addEvent({ project: id, actor: 'system', action: 'transcribe', payload: { chars: text.length, files: audio.length } });
  return { ok: true, chars: text.length, file: rp };
}
