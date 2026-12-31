// Phrase Sampler Harmony
// Speech: Linda Johnson (LibriVox), LJ001-0009, LJSpeech 1.1, public domain in the US.
// First hear the untouched speech waveform, then hear the same sample triggered as notes and harmony.
library("PhraseDemo", "./songwalker-phrase/v1/index.json", "@PHRASE_INDEX_SHA256@");
const speech = loadPreset("PhraseDemo/Original Speech");
const lead = loadPreset("PhraseDemo/Speech Lead");
const harmonySpeech = loadPreset("PhraseDemo/Speech Harmony");
const quarter = loadPreset("PhraseDemo/Speech Quarter Step");
song.beatsPerMinute = 90;
song.masterGainDb = -6;
song.instrument = speech;
C4@11.4 12

// The second call enters one beat later and adds an independent playhead.
echo() 1;
echo();
harmony(); 4;
quarterStep();

track echo() {
    track.instrument = lead;
    C4*76@1.6 1
    E4*76@1.2 2
    G4*74@1.5 2
}

track harmony() {
    track.instrument = harmonySpeech;
    C4*62@2
    E4*62@2
    G4*62@2 2
    D4*62@2
    F4*62@2
    A4*62@2 2
}

// Same triggered note, tuned 50 cents higher.
track quarterStep() {
    track.instrument = quarter;
    C4*76@2 2
}
