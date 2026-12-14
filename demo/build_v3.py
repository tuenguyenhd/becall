#!/usr/bin/env python3
"""BeCall v2 demo, voiced: the phone on the left, the spoken line's key words on the right (big, in the
app's comic font), cards for the hook and the path to mainnet.

The voice is already made (voice/narrate.py: VoxCPM2, local) as voice/lines/<id>.wav. Each segment's shots
are sped up to fit its voice when they run long (and the speed is shown), or hold their last frame.

Usage: python3 build_v3.py v3.json        -> out/becall-demo-v3.mp4 + .srt
       python3 build_v3.py v4.json --cut v4  -> out/becall-demo-v4.mp4 (v4-script.md, voice/lines-v4); same for v5, v6
       python3 build_v3.py v3.json --only 4
"""
import argparse, json, os, subprocess, textwrap, wave

W, H, FPS = 1920, 1080, 30
HERE = os.path.dirname(os.path.abspath(__file__))
FONT = '/System/Library/Fonts/Avenir Next.ttc'
COMIC = os.path.join(HERE, '..', 'app', 'node_modules', '@expo-google-fonts', 'bangers', '400Regular', 'Bangers_400Regular.ttf')
LIME, PINK, BG = '#c3f53c', '#ff3d7f', '#0d0f14'
PW, PH = 1080, 2340          # phone recording size
LEAD, GAP, TAIL = 0.25, 0.30, 0.45

ap = argparse.ArgumentParser()
ap.add_argument('board'); ap.add_argument('--only', type=int); ap.add_argument('--cut', default='v3')
a = ap.parse_args()
base = os.path.dirname(os.path.abspath(a.board))
cfg = json.load(open(a.board))
CUT = a.cut
LINES = 'lines' if CUT == 'v3' else f'lines-{CUT}'
out = os.path.join(base, 'out', CUT); os.makedirs(out, exist_ok=True)
SCRIPT = {}
for ln in open(os.path.join(base, f'{CUT}-script.md')):
    p = [x.strip() for x in ln.split('|')]
    if len(p) > 3 and p[1] and p[1][0].isdigit():
        SCRIPT[p[1]] = (p[2], p[3].strip('"'))


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(' '.join(cmd)[:400] + '\n' + r.stderr[-3000:])


def esc(p):
    return p.replace(':', r'\:').replace("'", r"\'")


def voice(ids, i, hold=0.0):
    """Join the segment's line wavs with even gaps; returns path, length and each line's span."""
    spans, t, parts = [], LEAD, []
    sr = None
    for lid in ids:
        with wave.open(os.path.join(base, 'voice', LINES, f'{lid}.wav')) as w:
            sr = sr or w.getframerate()
            assert w.getframerate() == sr and w.getnchannels() == 1
            frames = w.readframes(w.getnframes())
            d = w.getnframes() / sr
        parts.append(frames)
        spans.append((t, t + d)); t += d + GAP
    silence = lambda s: b'\x00\x00' * int(s * sr)
    body = silence(LEAD) + silence(GAP).join(parts) + silence(TAIL + hold)
    dur = LEAD + sum(e - s for s, e in spans) + GAP * (len(ids) - 1) + TAIL + hold
    path = os.path.join(out, f'v{i:02d}.wav')
    with wave.open(path, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes(body)
    return path, dur, spans


def segment(i, seg):
    wav, dur, spans = voice(seg['ids'], i, seg.get('hold', 0.0))
    shots = seg['shots']
    nat = [(s['end'] - s['start']) if 'end' in s else s['dur'] for s in shots]
    f = max(1.0, sum(nat) / dur)
    label = seg.get('label', '')
    if f >= 1.3:
        sp = f'{f:.1f}'.rstrip('0').rstrip('.') + '× speed'
        label = f'{label} · {sp}' if label else sp
    inputs, chains, labels = [], [], []
    full = seg.get('full')    # a full-frame card instead of the phone
    for k, (s, n) in enumerate(zip(shots, nat)):
        src = os.path.join(base, s['src'])
        if src.endswith('.png'):
            inputs += ['-loop', '1', '-t', f'{n:.3f}', '-i', src]
            trim = f'[{k}:v]fps={FPS},setpts=PTS-STARTPTS'
        else:
            inputs += ['-ss', str(s['start']), '-t', f'{n:.3f}', '-i', src]
            trim = f'[{k}:v]fps={FPS},setpts=(PTS-STARTPTS)/{f:.4f}'
        if full:
            chains.append(f'{trim},scale={W}:{H},format=yuv420p[s{k}]')
        else:
            x, y, w, h = s.get('zoom', [0, 0, PW, PH])
            chains.append(f'{trim},scale={PW}:{PH},crop={w}:{h}:{x}:{y},'
                          f'scale=1000:1010:force_original_aspect_ratio=decrease,'
                          f'pad=iw+12:ih+12:6:6:color=#2a2f3a[f{k}];'
                          f'color=c={BG}:s={W}x{H}:r={FPS}[g{k}];'
                          f'[g{k}][f{k}]overlay=x=(1060-w)/2+40:y=(H-h)/2:shortest=1,format=yuv420p[s{k}]')
        labels.append(f'[s{k}]')
    vf = ';'.join(chains) + ';' + ''.join(labels) + f'concat=n={len(shots)}:v=1:a=0,'
    vf += f'tpad=stop_mode=clone:stop_duration={dur:.3f},trim=duration={dur:.3f}'
    txt = []
    if not full:
        # Right column: the key words (big, comic), then the spoken sentence (small) for muted viewers.
        for j, (lid, (t0, t1)) in enumerate(zip(seg['ids'], spans)):
            spoken, key = SCRIPT[lid]
            end = spans[j + 1][0] if j + 1 < len(spans) else dur
            kf = os.path.join(out, f'k{i:02d}_{j}.txt'); open(kf, 'w').write('\n'.join(textwrap.wrap(key.upper(), 16)))
            sf_ = os.path.join(out, f't{i:02d}_{j}.txt'); open(sf_, 'w').write('\n'.join(textwrap.wrap(spoken, 40)))
            en = f"enable='between(t,{t0 - 0.05:.2f},{end:.2f})'"
            txt.append(f"drawtext=fontfile='{esc(COMIC)}':textfile='{esc(kf)}':fontsize=104:line_spacing=6:"
                       f"fontcolor={seg.get('color', LIME)}:x=1130:y=250:{en}")
            txt.append(f"drawtext=fontfile='{esc(FONT)}':textfile='{esc(sf_)}':fontsize=34:line_spacing=10:"
                       f"fontcolor=white@0.85:x=1130:y=h-330:{en}")
    if label:
        lf = os.path.join(out, f'l{i:02d}.txt'); open(lf, 'w').write(label)
        txt.append(f"drawtext=fontfile='{esc(FONT)}':textfile='{esc(lf)}':fontsize=24:fontcolor=white:"
                   f"box=1:boxcolor=black@0.6:boxborderw=12:x={'60' if full else '1130'}:y=h-80")
    txt.append(f"drawtext=fontfile='{esc(FONT)}':text='Voice\\: AI text-to-speech, made locally':fontsize=20:"
               f"fontcolor=white@0.4:x=w-text_w-28:y=22")
    vf += ',' + ','.join(txt)
    mp4 = os.path.join(out, f'seg{i:02d}.mp4')
    run(['ffmpeg', '-y', '-v', 'error', *inputs, '-i', wav, '-filter_complex', vf + '[v]',
         '-map', '[v]', '-map', f'{len(shots)}:a', '-r', str(FPS), '-c:v', 'libx264', '-crf', '19',
         '-preset', 'medium', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-t', f'{dur:.3f}', mp4])
    return mp4, dur, [SCRIPT[x][0] for x in seg['ids']], spans


segs, srt, t = [], [], 0.0
for i, seg in enumerate(cfg['segments']):
    if a.only is not None and i != a.only:
        continue
    mp4, dur, lines, spans = segment(i, seg)
    segs.append(mp4)
    for ln, (s0, s1) in zip(lines, spans):
        srt.append((t + s0, t + s1, ln))
    t += dur
    print(f'segment {i:2d}  {dur:5.1f}s', flush=True)

if a.only is None:
    lst = os.path.join(out, 'list.txt')
    open(lst, 'w').write(''.join(f"file '{p}'\n" for p in segs))
    final = os.path.join(base, 'out', f'becall-demo-{CUT}.mp4')
    run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', lst, '-c:v', 'copy',
         '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', final])

    def ts(x):
        return f'{int(x // 3600):02d}:{int(x % 3600 // 60):02d}:{int(x % 60):02d},{int(x * 1000 % 1000):03d}'

    with open(os.path.join(base, 'out', f'becall-demo-{CUT}.srt'), 'w') as fh:
        for n, (s0, s1, ln) in enumerate(srt, 1):
            fh.write(f'{n}\n{ts(s0)} --> {ts(s1)}\n{ln}\n\n')
    print(f'video {final}  ({t:.1f} s)')
