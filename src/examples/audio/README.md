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

## Sustained vocal and two new melodies

`maurolupo-aaahh-excerpt.wav` is the first 3.6 seconds of maurolupo's
**Aaahh** (Freesound 211628), dedicated to the public domain under CC0 1.0.
The fixture uses the openly published high-quality preview. SongWalker
converts it to mono PCM16 at 22,050 Hz and applies a 20 ms fade at the trim.
The dry pass otherwise keeps the original pitch and timing.

- [Aaahh, CC0 source and recording credit](https://freesound.org/people/maurolupo/sounds/211628/)
- [Public preview](https://cdn.freesound.org/previews/211/211628_3931578-hq.mp3)
- Public preview SHA-256 `1638aa7d9a940bad14a872eccad7cf1b11d949e8f162717aec1b514d7ed5e8f2`
- Bundled mono WAV SHA-256 `5216465e5f72f99e6f3fc4d53840d63812c1df36aa31a917283c1c68a07f5b63`

## Ensemble voices

The accompanied section of **One Voice, Two New Melodies** adds two other
CC0 recordings uploaded by maurolupo. Both fixtures use the openly published
high-quality previews with a short fade at each trim boundary. Each has its
own embedded pitch analysis.

- [Uuuhh, higher harmony voice](https://freesound.org/people/maurolupo/sounds/211629/). Starts 0.35 seconds into the preview, lasts 3.8 seconds.
- [Man Sings “Looo”, lower answering voice](https://freesound.org/people/maurolupo/sounds/213258/). Starts 0.42 seconds into the preview, lasts 2.5 seconds.
- Uuuhh mono WAV SHA-256 `0d94ac192a5077ef756a4bc63dd94544a7f83859847558bd645ec39822845f6a`
- Looo mono WAV SHA-256 `9cb10e3fb1186f15a282473876bcebe7fa3370e004a25957d7a11b45e99e1f0a`
