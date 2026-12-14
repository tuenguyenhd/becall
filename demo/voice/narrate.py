#!/usr/bin/env python3
"""Narrate the demo script in one voice: VoxCPM2 (local, MLX) clones the cast clip chosen by ear
(voice/cast/<voice>.wav) for every line, so the whole film is one person in one mood.

Each take is checked before it is kept: a plausible length for its words, and a whisper transcript
that matches the line (first and last words, and at least 85% of the words). Bad takes are redone.

Input:  ../v3-script.md (the table: | # | Spoken line | ...)
Output: lines/<id>.wav (48 kHz mono) and lines/report.txt
Usage:  <InteractiveApp>/.venv-tts/bin/python narrate.py [--script v4] [--voice b-dry] [ids...]
        (--script v4 reads ../v4-script.md and writes lines-v4/)
"""
import glob, os, re, subprocess, sys, wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = 'v3'
OUT = os.path.join(HERE, 'lines')
MODEL = 'mlx-community/VoxCPM2-8bit'
# Spoken forms for words a model tends to misread.
SAY = {'SKR': 'S K R', 'BeCall': 'Bee-Call', 'CoinGecko': 'Coin Gecko', 'SOL': 'Sol', 'devnet': 'dev-net', 'AI': 'A.I.'}


def script_lines():
    rows = []
    for ln in open(os.path.join(HERE, '..', f'{SCRIPT}-script.md')):
        m = re.match(r'\|\s*(\d+b?)\s*\|\s*([^|]+?)\s*\|', ln)
        if m:
            rows.append((m.group(1), m.group(2)))
    return rows


def pcm16k(path):
    """Mono float32 at 16 kHz for whisper (read here: faster-whisper's own decoder clashes with this PyAV)."""
    with wave.open(path) as w:
        sr, n, ch, width = w.getframerate(), w.getnframes(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(n)
    a = np.frombuffer(raw, dtype=np.int16 if width == 2 else np.int32).astype(np.float32)
    a /= 32768.0 if width == 2 else 2147483648.0
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1)
    t = np.arange(0, len(a) / sr, 1 / 16000)
    return np.interp(t, np.arange(len(a)) / sr, a).astype(np.float32)


def words(s):
    return re.findall(r"[a-z0-9']+", s.lower().replace('10,000', 'ten thousand').replace('-', ' '))


def matches(text, heard):
    """Same words, allowing whisper's spellings ("B Call", "Outtrade", "10,000"): compare the letters."""
    import difflib
    norm = lambda x: re.sub(r'[^a-z]', '', x.lower().replace('10,000', 'ten thousand').replace('30', 'thirty')
                            .replace('5 ', 'five ').replace('becall', 'bcall').replace('be call', 'bcall').replace('bee call', 'bcall'))
    a, b = norm(text), norm(heard)
    if not a or not b:
        return False
    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.85 and a[-4:] == b[-4:]


def main():
    args = sys.argv[1:]
    global SCRIPT, OUT
    voice = 'b-dry'
    if '--script' in args:
        i = args.index('--script'); SCRIPT = args[i + 1]; del args[i:i + 2]
        if SCRIPT != 'v3':
            OUT = os.path.join(HERE, f'lines-{SCRIPT}')
    if '--voice' in args:
        i = args.index('--voice'); voice = args[i + 1]; del args[i:i + 2]
    ref_audio = os.path.join(HERE, 'cast', f'{voice}.wav')
    ref_text = open(os.path.join(HERE, 'cast', f'{voice}.txt')).read()
    rows = [r for r in script_lines() if not args or r[0] in args]
    os.makedirs(OUT, exist_ok=True)

    from mlx_audio.tts.generate import generate_audio
    from mlx_audio.tts.utils import load_model
    from faster_whisper import WhisperModel
    model = load_model(MODEL)
    asr = WhisperModel('base.en', compute_type='int8')
    report = []
    for lid, text in rows:
        target = os.path.join(OUT, f'{lid}.wav')
        if os.path.exists(target):
            continue
        spoken = text
        for k, v in SAY.items():
            spoken = re.sub(rf'\b{re.escape(k)}\b', v, spoken)
        kept = None
        for attempt in range(5):
            for f in glob.glob(os.path.join(OUT, '_take*.wav')):
                os.remove(f)
            generate_audio(text=spoken, model=model, ref_audio=ref_audio, ref_text=ref_text, output_path=OUT,
                           file_prefix='_take', join_audio=True, audio_format='wav', verbose=False)
            made = sorted(glob.glob(os.path.join(OUT, '_take*.wav')))
            if not made:
                continue
            with wave.open(made[0]) as w:
                secs = w.getnframes() / w.getframerate()
            rate = len(words(text)) / secs
            heard = ' '.join(s.text.strip() for s in asr.transcribe(pcm16k(made[0]))[0])
            ok = 1.6 <= rate <= 4.2 and matches(text, heard)
            print(f'{lid} try {attempt + 1}: {secs:.1f}s {rate:.1f} w/s {"OK" if ok else "redo"} | {heard}', flush=True)
            if ok:
                kept = (made[0], secs, heard)
                break
        if not kept:
            raise SystemExit(f'could not narrate line {lid}: {text}')
        os.replace(kept[0], target)
        report.append(f'{lid}\t{kept[1]:.2f}s\t{text}\n\theard: {kept[2]}')
    with open(os.path.join(OUT, 'report.txt'), 'a') as fh:
        fh.write('\n'.join(report) + ('\n' if report else ''))
    total = sum(wave.open(f).getnframes() / wave.open(f).getframerate() for f in glob.glob(os.path.join(OUT, '[0-9]*.wav')))
    print(f'voice: {voice}  lines: {len(glob.glob(os.path.join(OUT, "[0-9]*.wav")))}  speech {total:.1f}s')


if __name__ == '__main__':
    main()
