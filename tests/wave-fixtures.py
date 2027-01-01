"""Generate exact timing and pitch fixtures without using analyzer output or third-party media."""
import argparse
import json
import math
import random
import wave
from array import array
from pathlib import Path

RATE = 22050


def fixture(root, name, duration, notes, hits, beats, downbeats, meters):
    output = array("f", [0.0]) * round(duration * RATE)
    rng = random.Random(9451)
    for note in notes:
        phase = 0.0
        length = note["end"] - note["start"]
        for index in range(round(note["start"] * RATE), round(note["end"] * RATE)):
            elapsed = index / RATE - note["start"]
            cents = note.get("bend_cents", 0) * max(0, min(1, elapsed / length))
            hz = 440 * 2 ** ((note["midi"] - 69 + cents / 100) / 12)
            phase += math.tau * hz / RATE
            attack = min(1.0, elapsed / 0.006)
            release = min(1.0, (length - elapsed) / 0.008)
            tone = math.sin(phase) + 0.12 * math.sin(phase * 2)
            output[index] += 0.23 * max(0.0, min(attack, release)) * tone
    for hit in hits:
        for step in range(round(0.04 * RATE)):
            index = round(hit * RATE) + step
            if index < len(output):
                output[index] += (rng.random() * 2 - 1) * 0.45 * math.exp(-step / (0.010 * RATE))
    pcm = array("h", (round(32767 * max(-1.0, min(1.0, value))) for value in output))
    import sys
    if sys.byteorder == "big":
        pcm.byteswap()
    with wave.open(str(root / (name + ".wav")), "wb") as stream:
        stream.setparams((1, 2, RATE, len(pcm), "NONE", "not compressed"))
        stream.writeframes(pcm.tobytes())
    (root / (name + ".json")).write_text(json.dumps({
        "duration": duration, "notes": notes, "hits": hits,
        "beats": beats, "downbeats": downbeats, "meters": meters,
    }, indent=2) + "\n")


def note(start, end, midi, role="pitched", **extra):
    return {"start": start, "end": end, "midi": midi, "role": role, **extra}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("out", type=Path)
    root = parser.parse_args().out
    root.mkdir(parents=True, exist_ok=True)
    beats = [0.25 + i * 0.5 for i in range(12)]
    fixture(root, "solo", 6.5,
            [note(t, t + 0.32, [57, 64, 69, 62][i % 4], **({"bend_cents": 80} if i == 5 else {})) for i, t in enumerate(beats)],
            [], beats, beats[::4], [{"at": beats[0], "beats": 4}])
    fixture(root, "chords", 6.5,
            [note(t, t + 0.32, pitch + (index % 2) * 2) for index, t in enumerate(beats) for pitch in (53, 57, 60)],
            [], beats, beats[::4], [{"at": beats[0], "beats": 4}])
    fixture(root, "drums", 6.5, [], beats, beats, beats[::4], [{"at": beats[0], "beats": 4}])
    fixture(root, "dense", 6.5,
            [note(t + offset, t + end, pitch + i % 3, role) for i, t in enumerate(beats)
             for offset, end, pitch, role in [(0.00, 0.44, 40, "bass"), (0.04, 0.30, 67, "lead"),
                                              (0.00, 0.38, 52, "other"), (0.00, 0.38, 57, "other"),
                                              (0.14, 0.38, 74, "other")]],
            [t + offset for t in beats for offset in (0, 0.25)], beats, beats[::4], [{"at": beats[0], "beats": 4}])
    changing_beats = beats[:8] + [4.25 + i * 0.60 for i in range(9)]
    fixture(root, "changing-grid", 10.0,
            [note(t, t + 0.23, 57 + i % 5) for i, t in enumerate(changing_beats)],
            [], changing_beats, changing_beats[:8:4] + changing_beats[8::3],
            [{"at": changing_beats[0], "beats": 4}, {"at": changing_beats[8], "beats": 3}])
    fixture(root, "chunk-boundaries", 65.0,
            [note(t - 0.45, t + 0.45, 52 + index % 8) for index, t in enumerate(range(8, 65, 8))],
            [], [], [], [])


if __name__ == "__main__":
    main()
