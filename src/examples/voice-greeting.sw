// Hear the words plain, then hear the same line with both kinds of bend.
const speaker = Voice({ preset: "soft" });
const legato = Voice({ preset: "soft", overlap: "hold" });
const attack = Voice({ preset: "soft", overlap: "retrigger" });
const vocalEcho = Delay({ beats: 1/4, feedback: 0.18, mix: 0.09 });
const vocalRoom = Reverb({ roomSize: 0.27, damping: 0.65, mix: 0.11 });
const bell = Oscillator({ type: "sine", gain: 0.09, attack: 0.08, release: 0.8 });

const glass = Oscillator({type: "additive", partials: [1, 0.40, 0.015, 0.16], gain: 0.08, attack: 0.025, release: 0.65});
song.beatsPerMinute = 86;
song.endMode = "release";
song.masterGainDb = 8;
song.peakCeilingDbtp = -1;

speak() 3.3;
held() 5.7;
retriggered() 5.7;
coda();

track speak() {
    track.instrument = speaker;
    "See you next time." 3
}

track held() {
    track.instrument = legato;
    track.effects = [vocalEcho, vocalRoom];
    // “You” overlaps the vowel in “See” to bend up without a new attack.
    "See"^D3@1.41 1.08
    "you"^A3@1.30 1.50
    "next"^F#3@0.77 1.10
    "time"^D3@1.55 1.8
}

track retriggered() {
    track.instrument = attack;
    track.effects = [vocalEcho, vocalRoom];
    // The new syllable starts a fresh attack while the pitch bends down.
    "See"^A3@1.41 1.08
    "you"^D3@1.30 1.50
    "next"^F#3@0.77 1.10
    "time"^D3@1.55 1.8
}

track coda() {
    track.instrument = bell;
    D4@1.5 1.5
    A3@1.5 1.5
    track.instrument = glass;
    D3@3
    A3@3 4
}
