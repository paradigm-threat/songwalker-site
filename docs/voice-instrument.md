# Songwalker voice instrument

`Voice` speaks quoted English and sings text with a written pitch. It uses one shared English pronunciation dictionary and synthesizes speech and singing in the Rust audio engine. Soft, bright, and retro robot are generic starter voices built into the runtime. Their names stay available across songs, and Songwalker may refine or replace how they sound in a future release.

```songwalker
const singer = Voice({ preset: "soft", overlap: "hold" });
greeting();

track greeting() {
    track.instrument = singer;
    "Take a breath." 3
    "Hel-"^G4@1.25 1
    "lo"^A4@1.5 1.5
}
```

A trailing hyphen joins syllables for whole-word pronunciation (such as `"Hel-"` followed by `"lo"`). Give each cue its own pitch. `@` sets the audible gate, and the separate beat value advances the track.

| Setting | Values |
| --- | --- |
| `preset` | Built-in starter voice: `soft`, `bright`, or `robot`. |
| `release` | `natural` lets a word finish. `gate` fits the whole cue inside the gate. |
| `overlap` | `polyphonic` plays both cues independently. `hold` pronounces the next syllable and glides without restarting the envelope. `retrigger` ends the old voice at the next onset and starts the glide on the new voice. |
| `gain`, `formantScale`, `breath` | Optional adjustments to loudness, vocal resonance, and breath. |

A bend only connects overlapping sung cues belonging to one instrument binding in one executing track call. Natural speech and consonant tails can overlap independently. The instrument settings editor previews changes before Apply. Edit quoted text and written pitches in Code. The visual views show the cues and can take you to their source.

**Voice Greeting** speaks a short line, then sings it twice. The soft voice bends up a fifth on “you” without restarting the attack. On the second pass, it bends down a fifth on “you” and starts a fresh attack. Both sung passes use a quiet echo and a small room reverb. The spoken line stays dry. Leave space after words with final consonants when using natural release. Sustain the vowel on a longer note and let the end of the word remain brief.

## Starter voices and exact playback

Starter voices play offline from plain `.sw`. They are replaceable defaults supplied by Songwalker. A voice archive saves the editable source, starter voice name, and settings such as gain and formant scale. A newer runtime can play those same settings with an updated starter voice.

Custom voice libraries are planned for authors who need exact playback across releases. A `.swa` will carry the versioned voice assets and identify the compatible renderer.

A receiver needs a Voice-enabled engine to render voice scores. Audio-stream receivers can play the host's rendered audio.

For local builds, build the matching Songwalker JS SDK with the Voice-enabled Rust WebAssembly bundle, then point `SONGWALKER_JS_DIST` at that SDK's `dist` directory. Include the runtime's CMU dictionary notice with published builds.

## Sampled choir vowels

Choose **Twinkle, Twinkle (Vowel Choir)** to hear the sampled Ah, Oh, and Ooh
vowels in a melody and harmony. **Frère Jacques (Talking Choir)** speaks “Are you
sleeping?”, sings the same line with `Voice`, then starts a two-part round that
uses all three sampled vowels. Both `.swa` archives embed the scores, sample
presets, audio, and credits. The player uses the same sampler for playback,
export, and seeking.
[Twinkle score](https://www.gutenberg.org/files/42711/42711-h/images/page-39.jpg) ·
[Frère Jacques score](https://www.gutenberg.org/files/42711/42711-h/images/page-18.jpg)

```songwalker
const choir = Choir({ah: "Vowels/Ah", oh: "Vowels/Oh", ooh: "Vowels/Ooh", oo: "Vowels/Ooh"});
section()

track section() {
    track.instrument = choir;
    "Ah"^C4@4 2
    "Ooh"^E4@4 4
}
```

Register the sample library with `library()` before using its presets. Each typed
vowel chooses a preset at the start of that note and keeps it through release.
Vowel labels are case insensitive. Several labels can point to the same preset.
Plain notes and bracketed chords use the `ah` preset. For mixed vowels in a chord,
put the quoted notes at the same beat. Edit the quoted cues in Code.
