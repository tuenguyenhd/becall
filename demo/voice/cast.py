#!/usr/bin/env python3
"""Cast the BeCall narrator: design three voices from a written brief with Qwen3-TTS VoiceDesign
(local, open weights, MLX), each reading the same two real lines of the script.

Brief: hackathon judges and crypto-native players, on a laptop or phone. They should end up
thinking "that's fair, and fun". Tone: confident, playful, a little cheeky. Not a hype announcer,
not a corporate explainer, not a robot.

Usage: <InteractiveApp>/.venv-tts/bin/python cast.py
"""
import os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "cast")
LINES = ("Everyone in crypto says they would have caught that pump. "
         "Fine. Prove it. Five minutes, ten thousand play dollars, one stranger.")
VOICES = {
    # Differ in one clear way each: energy, warmth, pace.
    "a-streamer": "A young man in his late twenties, a friendly crypto streamer talking to his viewers. "
                  "Upbeat and quick, a grin in the voice, casual American accent, confident but not shouting.",
    "b-dry": "A woman in her thirties with a dry, witty delivery, like a sharp podcast host. "
             "Calm, clear, slightly amused, medium pace, neutral American accent.",
    "c-narrator": "A man in his forties with a warm, low, assured voice, like a modern tech product film narrator. "
                  "Unhurried, clear diction, quietly confident, a hint of a smile.",
}

os.makedirs(OUT, exist_ok=True)
for key, desc in VOICES.items():
    if os.path.exists(os.path.join(OUT, f"{key}.wav")):
        continue
    subprocess.run([sys.executable, "-m", "mlx_audio.tts.generate", "--model",
                    "mlx-community/Qwen3-TTS-12Hz-1.7B-VoiceDesign-8bit", "--text", LINES, "--instruct", desc,
                    "--lang_code", "english", "--output_path", OUT, "--file_prefix", key, "--join_audio",
                    "--audio_format", "wav"], check=True, capture_output=True)
    made = sorted(f for f in os.listdir(OUT) if f.startswith(key) and f.endswith(".wav") and f != f"{key}.wav")
    if made:  # older mlx-audio adds a suffix; newer writes <key>.wav itself
        os.replace(os.path.join(OUT, made[0]), os.path.join(OUT, f"{key}.wav"))
    open(os.path.join(OUT, f"{key}.txt"), "w").write(LINES)
    print("ok", key, flush=True)
