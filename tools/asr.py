# 视频/音频转写：输入媒体文件，输出逐字稿。
# 用本机已有的 asr 环境（faster-whisper），不上传云端。
#
# 用法：
#   python asr-transcribe.py <媒体文件> [--out <输出目录>] [--model large-v3] [--lang zh]

import argparse
import json
import os
import sys
import time


def fmt_srt_time(sec):
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    ms = int(round((sec - int(sec)) * 1000))
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("media")
    ap.add_argument("--out", default=None)
    ap.add_argument("--model", default="large-v3")
    ap.add_argument("--lang", default="zh")
    # 8G 内存的机器：large-v3 int8 加载即 OOM；medium 用默认线程数也会在生成阶段 OOM。
    # 降线程（2）+ 小 beam（1）能把峰值压下来，代价是速度。
    ap.add_argument("--threads", type=int, default=0, help="CPU 线程数，0=自动")
    ap.add_argument("--beam", type=int, default=5, help="beam size，1 最省内存/最快")
    args = ap.parse_args()

    src = os.path.abspath(args.media)
    if not os.path.isfile(src):
        print(json.dumps({"ok": False, "error": f"文件不存在：{src}"}, ensure_ascii=False))
        return 2

    out_dir = os.path.abspath(args.out or os.path.join(os.path.dirname(src), "transcript"))
    os.makedirs(out_dir, exist_ok=True)
    base = os.path.splitext(os.path.basename(src))[0]

    t0 = time.time()
    from faster_whisper import WhisperModel

    model = WhisperModel(
        args.model,
        device="cpu",
        compute_type="int8",
        cpu_threads=args.threads or 0,
    )
    t_load = time.time() - t0

    t1 = time.time()
    segments, info = model.transcribe(
        src,
        language=args.lang,
        vad_filter=True,
        beam_size=args.beam,
    )

    rows = []
    text_parts = []
    for seg in segments:
        rows.append({
            "start": round(seg.start, 2),
            "end": round(seg.end, 2),
            "text": seg.text.strip(),
        })
        text_parts.append(seg.text.strip())
    t_asr = time.time() - t1

    txt_path = os.path.join(out_dir, base + ".txt")
    srt_path = os.path.join(out_dir, base + ".srt")
    json_path = os.path.join(out_dir, base + ".json")

    with open(txt_path, "w", encoding="utf-8") as f:
        f.write("\n".join(text_parts))

    with open(srt_path, "w", encoding="utf-8") as f:
        for i, r in enumerate(rows, 1):
            f.write(f"{i}\n{fmt_srt_time(r['start'])} --> {fmt_srt_time(r['end'])}\n{r['text']}\n\n")

    duration = round(rows[-1]["end"], 1) if rows else 0
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump({
            "source": src,
            "model": args.model,
            "language": info.language,
            "duration_sec": duration,
            "segments": rows,
            "elapsed": {"model_load": round(t_load, 1), "transcribe": round(t_asr, 1)},
        }, f, ensure_ascii=False, indent=2)

    print(json.dumps({
        "ok": True,
        "txt": txt_path,
        "srt": srt_path,
        "json": json_path,
        "chars": sum(len(x) for x in text_parts),
        "segments": len(rows),
        "duration_sec": duration,
        "model_load_sec": round(t_load, 1),
        "transcribe_sec": round(t_asr, 1),
        "realtime_factor": round(t_asr / duration, 2) if duration else None,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
