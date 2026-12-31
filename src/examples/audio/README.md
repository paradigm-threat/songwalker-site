# Spoken Phrase Sampler example

`LJ001-0009.wav` is Linda Johnson reading a passage about printing for LibriVox.
It is excerpt LJ001-0009 from Keith Ito's LJSpeech 1.1. The dataset lists the
recording and text as public domain in the United States. The bundled WAV is
mono 16-bit PCM at 22,050 Hz. The adjacent JSON contains Songwalker's measured
pitch contour in seconds and Hertz.

- [LJSpeech source, license, and credits](https://keithito.com/LJ-Speech-Dataset/)
- [Dataset mirror and clip ID](https://huggingface.co/datasets/jpalgo/lj-speech-original/viewer/default/train)

Transcript

> Printing, then, for our purpose, may be considered as the art of making books by means of movable types.

## Human vocal tuning comparison

`producer-space-feel-the-rhythm.wav` contains the full isolated vocal
**Can You Feel The Rhythm** from Producer Space's Soulful House Vocals pack.
Producer Space dedicates the recording to the public domain under CC0 1.0.
SongWalker downmixes the original stereo file to mono and resamples it to
22,050 Hz PCM16. The first pass retains the recording's original timing and
pitch. The two correction passes use that exact waveform with the same
reviewed targets.

- [Producer Space license and clearance](https://producerspace.com/license)
- [Original WAV](https://archive.org/download/producer-space-cc0-sample-library/Producer%20Space/Packs/Soulful%20House%20Vocals/SHV%20-%20Ab%20minor%20-%20124%20BPM%20-%20Can%20You%20Feel%20The%20Rhythm.wav)
- Original WAV SHA-256 `883f10d7e888cba3fcf2f571549c4ecfc21a38fa2261826137b84222413141f6`
- Bundled mono WAV SHA-256 `9dd6a383c769ca927180f4fe93cfb1e1ccf6b417c1f45feede08426cd1c8bb3c`
