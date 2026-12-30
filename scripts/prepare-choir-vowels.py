"""Build the Typed Vowel Choir from the three credited VocalSet singers."""

import argparse
import array
import math
import statistics
import subprocess
import sys
import wave
from pathlib import Path

RATE = 24_000
ROOT_HZ = 440 * 2 ** (-9 / 12)
FRAMES = 38_400
CROSSFADE = 2_400
SINGERS = ("f2", "f3", "m4")
VOWELS = {"ah": "a", "oh": "o", "ooh": "u"}


def read_pcm(path):
    data = array.array("h", subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path),
        "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-",
    ]))
    if sys.byteorder != "little":
        data.byteswap()
    return data


def correlation(data, start, lag):
    first = data[start:start + 1_800]
    second = data[start + lag:start + lag + 1_800]
    dot = sum(a * b for a, b in zip(first, second))
    power = sum(a * a for a in first) * sum(b * b for b in second)
    return dot / max(1, math.sqrt(power))


def stable_pitch(data, start):
    # The selected VocalSet tokens are sustained near C4.
    scores = {lag: correlation(data, start, lag) for lag in range(84, 102)}
    lag = max(range(85, 101), key=scores.__getitem__)
    left, middle, right = (scores[lag - 1], scores[lag], scores[lag + 1])
    if middle < 0.8 or middle <= left or middle <= right:
        return None
    return RATE / (lag + 0.5 * (left - right) / (left - 2 * middle + right))


def tuned_loop(data, name, detune_cents):
    estimates = []
    for index in range(len(data) // 3, len(data) * 2 // 3, RATE // 5):
        if (hz := stable_pitch(data, index)) is not None:
            estimates.append((index, hz))
    if len(estimates) < 5:
        raise ValueError(f"{name}: insufficient steady vocal pitch")

    target = ROOT_HZ * 2 ** (detune_cents / 1_200)
    pitch = statistics.median(hz for _, hz in estimates)
    rate_ratio = target / pitch
    source_frames = math.ceil((FRAMES + CROSSFADE) * rate_ratio) + 2
    center = statistics.median(index for index, _ in estimates)
    stable = [index for index, hz in estimates if abs(hz - pitch) / pitch < 0.025]
    candidates = [
        index for index in stable
        if sum(index <= other <= index + source_frames for other in stable) >= 5
        and index + source_frames <= len(data)
    ]
    if not candidates:
        raise ValueError(f"{name}: no stable segment long enough to loop")
    start = min(candidates, key=lambda index: abs(index + source_frames / 2 - center))
    segment = data[start:start + source_frames]
    mean = statistics.mean(segment)
    rms = math.sqrt(statistics.mean((sample - mean) ** 2 for sample in segment))
    if rms < 64:
        raise ValueError(f"{name}: vowel is too quiet")

    def resample(frame):
        position = frame * rate_ratio
        index = int(position)
        fraction = position - index
        return (segment[index] + fraction * (segment[index + 1] - segment[index]) - mean) / rms

    loop = [resample(frame) for frame in range(FRAMES)]
    for frame in range(CROSSFADE):
        blend = (1 - math.cos(math.pi * frame / (CROSSFADE - 1))) / 2
        loop[frame] = resample(FRAMES + frame) * (1 - blend) + loop[frame] * blend
    print(f"{name}: {pitch:.2f} Hz -> {target:.2f} Hz")
    return loop


def save_mix(layers, path):
    mix = [sum(samples) / len(layers) for samples in zip(*layers, strict=True)]
    peak = max(map(abs, mix))
    # Songwalker's sampler leaves the loop on release. Keep two cycles past
    # the loop end so the envelope can decay even when the note was near it.
    mix *= 3
    for index in range(len(mix) - 2_400, len(mix)):
        mix[index] *= (len(mix) - 1 - index) / 2_399
    pcm = array.array("h", (round(0.65 * sample * 32_767 / peak) for sample in mix))
    if sys.byteorder != "little":
        pcm.byteswap()
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        stream.writeframes(pcm.tobytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Directory of the credited VocalSet WAVs")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    for label, vowel in VOWELS.items():
        layers = []
        for singer, cents in zip(SINGERS, (-2, 0, 2), strict=True):
            name = f"{singer}_long_straight_{vowel}.wav"
            layers.append(tuned_loop(read_pcm(args.source / name), name, cents))
        save_mix(layers, args.output / f"{label}.wav")


if __name__ == "__main__":
    main()
