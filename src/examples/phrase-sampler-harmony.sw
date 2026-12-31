// Phrase Sampler Harmony
// A synthetic vowel recording plays through mono and polyphonic Sampler presets.
library("PhraseDemo", "./songwalker-phrase/v1/index.json", "@PHRASE_INDEX_SHA256@");
const vowels = loadPreset("PhraseDemo/Vowel Lead");
const harmonyVowels = loadPreset("PhraseDemo/Vowel Harmony");
song.beatsPerMinute = 90;
song.masterGainDb = -8;
song.instrument = vowels;

// The gap after A3 pauses the recording. C4 overlaps E4 for a pitch slide.
A3@1 2
C4@2.5 2
E4@2 2

// Two calls to the same track overlap. Each inherits the root cursor at its
// own start, then follows its own pauses. Harmony enters with the second call.
echo() 1;
echo();
harmony();

// The root sampler keeps its own place while the tracks play.
A3@3 4

track echo() {
    track.instrument = vowels;
    E4@0.75 1
    A4@0.75 1
    G4@1.5 2
}

track harmony() {
    track.instrument = harmonyVowels;
    C4@2
    E4@2
    G4@2 2
    D4@2
    F4@2
    A4@2 2
}
