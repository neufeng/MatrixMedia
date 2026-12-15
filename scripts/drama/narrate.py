"""同一部成片只加载一次本地模型，逐句输出 WAV。"""
import json
import sys
import subprocess
from pathlib import Path

import mlx.core as mx
import numpy as np
import soundfile as sf
from mlx_audio.tts.utils import load_model


def lili_pitch(samples, rate, text):
    # 李黎：随实际发声区间调整起音和收尾，问句保留上扬。
    active = np.flatnonzero(np.abs(samples) > np.max(np.abs(samples)) * .015)
    if len(active) < 2:
        return samples
    start, end = active[0], active[-1]
    tail = .54 if text.rstrip().endswith(("？", "?")) else -.72
    progress = (np.arange(len(samples)) - start) / (end - start)
    pitch = np.interp(progress, [0, .14, .5, .83, 1], [.35, .45, .06, .3, tail])
    times = np.cumsum(2 ** (-pitch / 12))
    return np.interp(np.arange(max(0, start - int(.15 * rate)), times[-1]), times, samples)


def style_voice(samples, rate, voice, ffmpeg, text):
    # 按实际语音中的静音段调整停顿，避免在音节中间剪切。
    fast = voice == "jiangxiaoya"
    frame = rate // 100
    levels = np.maximum.reduceat(np.abs(samples), np.arange(0, len(samples), frame))
    quiet = levels < levels.max() * 0.012
    edges = np.flatnonzero(np.diff(np.r_[False, quiet, False]))
    parts, start = [], 0
    for left, right in edges.reshape(-1, 2):
        if right - left < 16 or left == 0 or right == len(levels):
            continue
        mid = (left + right) // 2 * frame
        if fast:
            cut = (right - left - 12) * frame // 2
            parts.append(samples[start:mid-cut])
            start = mid + cut
        elif voice == "tietou":
            parts.extend([samples[start:mid], np.zeros(10 * frame)])
            start = mid
    parts.append(samples[start:])
    if fast:
        # 姜小牙：提速、轻抬音高，突出鼻腔共鸣。
        filters = (f"asetrate={round(rate*1.025)},aresample={rate},atempo=1.13,"
                   "equalizer=f=310:t=q:w=2:g=2.15,equalizer=f=670:t=q:w=2:g=-2.52,"
                   "equalizer=f=1120:t=q:w=2.3:g=3.11,equalizer=f=2500:t=q:w=1.5:g=1.26")
    elif voice == "lili":
        parts = [lili_pitch(samples, rate, text)]
        filters = ("highpass=f=100,equalizer=f=2900:t=q:w=1:g=2,"
                   "acompressor=threshold=0.14:ratio=2:attack=8:release=100")
    else:
        # 铁头：保留童声，略降音高和语速。
        filters = (f"asetrate={round(rate*.97984)},aresample={rate},atempo=.95968,"
                   "equalizer=f=280:t=q:w=.85:g=2.18,equalizer=f=3200:t=q:w=1:g=.67")
    raw = subprocess.check_output([
        ffmpeg, "-loglevel", "error", "-f", "f32le", "-ar", str(rate), "-ac", "1",
        "-i", "-", "-af", filters, "-f", "f32le", "-"
    ], input=np.concatenate(parts).astype("<f4").tobytes())
    return np.frombuffer(raw, dtype="<f4")


def main():
    home = Path(sys.argv[1])
    profile = Path(sys.argv[2]) if len(sys.argv) > 2 else home
    lines = json.loads(Path("lines.json").read_text(encoding="utf8"))
    ref, rate = sf.read(profile / "ref.wav", dtype="float32")
    transcript = (profile / "ref.txt").read_text(encoding="utf8").strip()
    if rate != 24000 or ref.ndim != 1 or not transcript:
        raise ValueError("Invalid reference")
    audio = mx.array(ref)
    mx.random.seed(57)
    model = load_model(str(home / "model"))
    voice = profile.name if profile != home else "fengshen"
    seeds = {"jiangxiaoya": 42, "tietou": 42, "lili": 57}
    if profile != home:
        # 与米小圈试听时的随机种子设置顺序保持一致。
        mx.random.seed(seeds.get(voice, 57))
    for i, text in enumerate(lines):
        print(f"LINE {i+1}", flush=True)
        chunks = model.generate(
            text=text, lang_code="chinese", ref_audio=audio,
            ref_text=transcript, temperature=0.65, max_tokens=200,
        )
        samples = np.concatenate([np.asarray(g.audio).flatten() for g in chunks])
        if voice in seeds:
            ffmpeg = sys.argv[3] if len(sys.argv) > 3 else "ffmpeg"
            samples = style_voice(samples, model.sample_rate, voice, ffmpeg, text)
        peak = np.max(np.abs(samples))
        if not np.isfinite(peak) or peak < 0.001:
            raise ValueError("Invalid audio")
        if len(samples) > 8 * model.sample_rate:
            print("TOO_LONG", flush=True)
            return 2
        sf.write(f"{i}.wav", samples * (0.92 / peak), model.sample_rate)
    return 0


if __name__ == "__main__":
    sys.exit(main())
