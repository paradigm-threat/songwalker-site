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

**Voice Greeting** demonstrates both bend modes. The soft voice glides up a fifth on “hello” with a held attack. The robot voice glides down a fifth on “hear” after retriggering. The bright voice then sings two separate notes at their written pitches.

## Starter voices and exact playback

Starter voices play offline from plain `.sw`. They are replaceable defaults supplied by Songwalker. A voice archive saves the editable source, starter voice name, and settings such as gain and formant scale. A newer runtime can play those same settings with an updated starter voice.

Custom voice libraries are planned for authors who need exact playback across releases. A `.swa` will carry the versioned voice assets and identify the compatible renderer.

A receiver needs a Voice-enabled engine to render voice scores. Audio-stream receivers can play the host's rendered audio.

For local builds, build the matching Songwalker JS SDK with the Voice-enabled Rust WebAssembly bundle, then point `SONGWALKER_JS_DIST` at that SDK's `dist` directory. Include the runtime's CMU dictionary notice with published builds.
