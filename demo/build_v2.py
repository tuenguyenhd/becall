#!/usr/bin/env python3
"""Voiced demo cut: big phone on the left, the spoken line on the right, zooms on key moments.

Usage: <venv-with-kokoro-onnx>/bin/python build_v2.py v2.json --model DIR
The voice comes from Kokoro (local, open weights). Each segment's shots are sped up to fit its
lines when they run long (the speed is then shown on screen), or hold their last frame when short.
"""
import argparse, json, os, subprocess, textwrap
import numpy as np
import soundfile as sf

W, H, FPS, SR = 1920, 1080, 30, 24000
FONT = '/System/Library/Fonts/Avenir Next.ttc'
LIME, BG = '#c6f432', '#0f1115'
GAP, TAIL = 0.28, 0.45

ap = argparse.ArgumentParser()
ap.add_argument('board'); ap.add_argument('--model', required=True); ap.add_argument('--only', type=int)
a = ap.parse_args()
base = os.path.dirname(os.path.abspath(a.board))
cfg = json.load(open(a.board))
out = os.path.join(base, 'out', 'v2'); os.makedirs(out, exist_ok=True)

from kokoro_onnx import Kokoro
tts = Kokoro(os.path.join(a.model, 'kokoro-v1.0.onnx'), os.path.join(a.model, 'voices-v1.0.bin'))


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(r.stderr[-3000:])


def voice(lines, i):
    """One wav per segment; returns its path, total seconds and each line's (start, end)."""
    parts, spans, t = [], [], 0.25
    parts.append(np.zeros(int(0.25 * SR), dtype=np.float32))
    for ln in lines:
        spoken = ln
        for k, v in cfg.get('say', {}).items():
            spoken = spoken.replace(k, v)
        s, sr = tts.create(spoken, voice=cfg.get('voice', 'af_heart'), speed=cfg.get('speed', 1.0), lang='en-us')
        assert sr == SR
        d = len(s) / SR
        spans.append((t, t + d)); t += d + GAP
        parts += [s.astype(np.float32), np.zeros(int(GAP * SR), dtype=np.float32)]
    parts.append(np.zeros(int(TAIL * SR), dtype=np.float32))
    wav = os.path.join(out, f'v{i:02d}.wav')
    sf.write(wav, np.concatenate(parts), SR)
    return wav, t + TAIL, spans


def esc(p):
    return p.replace(':', r'\:').replace("'", r"\'")


def segment(i, seg):
    wav, dur, spans = voice(seg['lines'], i)
    shots = seg['shots']
    nat = [(s['end'] - s['start']) if 'end' in s else s['dur'] for s in shots]
    f = max(1.0, sum(nat) / dur)          # speed-up needed to fit the voice
    label = seg.get('label', '')
    if f >= 1.3:
        sp = f'{f:.1f}'.rstrip('0').rstrip('.') + '× speed'
        label = f'{label} · {sp}' if label else sp
    inputs, chains, labels = [], [], []
    for k, (s, n) in enumerate(zip(shots, nat)):
        src = os.path.join(base, s['src'])
        if src.endswith('.png'):
            inputs += ['-loop', '1', '-t', f'{n:.3f}', '-i', src]
            trim = f'[{k}:v]fps={FPS},setpts=PTS-STARTPTS'
        else:
            inputs += ['-ss', str(s['start']), '-t', f'{n:.3f}', '-i', src]
            trim = f'[{k}:v]fps={FPS},setpts=(PTS-STARTPTS)/{f:.4f}'
        x, y, w, h = s.get('zoom', [0, 0, 1080, 1920])
        # foreground: the phone (or a zoomed part of it) fitted into a 1000x1010 box
        chains.append(f'{trim},scale=1080:1920,'
                      f'crop={w}:{h}:{x}:{y},scale=1000:1010:force_original_aspect_ratio=decrease,'
                      f'pad=iw+12:ih+12:6:6:color=#2a2f3a[f{k}];'
                      f'color=c={BG}:s={W}x{H}:r={FPS}[g{k}];'
                      f'[g{k}][f{k}]overlay=x=(1060-w)/2+40:y=(H-h)/2:shortest=1,format=yuv420p[s{k}]')
        labels.append(f'[s{k}]')
    vf = ';'.join(chains) + ';' + ''.join(labels) + f'concat=n={len(shots)}:v=1:a=0,'
    vf += f'tpad=stop_mode=clone:stop_duration={dur:.3f},trim=duration={dur:.3f}'
    # right column: the line being spoken, plus the title or end card
    txt = []
    for j, (ln, (t0, t1)) in enumerate(zip(seg['lines'], spans)):
        tf = os.path.join(out, f't{i:02d}_{j}.txt')
        open(tf, 'w').write('\n'.join(textwrap.wrap(ln, 22)))
        end = spans[j + 1][0] if j + 1 < len(spans) else dur
        txt.append(f"drawtext=fontfile='{esc(FONT)}':textfile='{esc(tf)}':fontsize=62:line_spacing=14:"
                   f"fontcolor=white:x=1150:y=(h-text_h)/2:enable='between(t,{t0 - 0.05:.2f},{end:.2f})'")
    if seg.get('title') or seg.get('end'):
        txt.append(f"drawtext=fontfile='{esc(FONT)}':text='BeCall':fontsize=120:fontcolor={LIME}:x=1150:y=150")
    if seg.get('end'):
        tf = os.path.join(out, f'e{i:02d}.txt')
        open(tf, 'w').write('github.com/tuenguyenhd/becall/releases')
        txt.append(f"drawtext=fontfile='{esc(FONT)}':textfile='{esc(tf)}':fontsize=40:fontcolor={LIME}:x=1150:y=h-180")
    if label:
        tf = os.path.join(out, f'l{i:02d}.txt')
        open(tf, 'w').write(label)
        txt.append(f"drawtext=fontfile='{esc(FONT)}':textfile='{esc(tf)}':fontsize=30:fontcolor=white:"
                   f"box=1:boxcolor=black@0.55:boxborderw=14:x=1150:y=h-110")
    txt.append(f"drawtext=fontfile='{esc(FONT)}':text='Voice\\: text-to-speech':fontsize=22:fontcolor=white@0.45:x=w-text_w-30:y=24")
    vf += ',' + ','.join(txt)
    mp4 = os.path.join(out, f'seg{i:02d}.mp4')
    run(['ffmpeg', '-y', '-v', 'error', *inputs, '-i', wav, '-filter_complex', vf + '[v]',
         '-map', '[v]', '-map', f'{len(shots)}:a', '-r', str(FPS), '-c:v', 'libx264', '-crf', '19',
         '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-t', f'{dur:.3f}', mp4])
    return mp4, dur, seg['lines'], spans


segs, srt, t = [], [], 0.0
for i, seg in enumerate(cfg['segments']):
    if a.only is not None and i != a.only:
        continue
    mp4, dur, lines, spans = segment(i, seg)
    segs.append(mp4)
    for ln, (s0, s1) in zip(lines, spans):
        srt.append((t + s0, t + s1, ln))
    t += dur
    print(f'segment {i:2d}  {dur:5.1f}s')

lst = os.path.join(out, 'list.txt')
open(lst, 'w').write(''.join(f"file '{p}'\n" for p in segs))
final = os.path.join(base, 'out', 'becall-demo-voice.mp4')
run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c:v', 'copy', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', final])


def ts(x):
    return f'{int(x // 3600):02d}:{int(x % 3600 // 60):02d}:{int(x % 60):02d},{int(x * 1000 % 1000):03d}'


with open(os.path.join(base, 'out', 'becall-demo-voice.srt'), 'w') as fh:
    for n, (s0, s1, ln) in enumerate(srt, 1):
        fh.write(f'{n}\n{ts(s0)} --> {ts(s1)}\n{ln}\n\n')
print(f'video {final}  ({t:.1f} s)')
