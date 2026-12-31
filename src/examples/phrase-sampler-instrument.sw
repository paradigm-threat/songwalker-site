// Phrase Sampler Instrument
// First play the complete recorded waveform, including its original bends and rests.
// After the pause, use the same audio as an editable Phrase with new pitches.
library("PhraseDemo", "./songwalker-phrase/v1/index.json", "@PHRASE_INDEX_SHA256@");
const original = loadPreset("PhraseDemo/Original Instrument");
const pitched = loadPreset("PhraseDemo/Instrument Phrase");
const quarter = loadPreset("PhraseDemo/Instrument Quarter Step");

song.beatsPerMinute = 100;
song.masterGainDb = -6;
song.instrument = original;
C4@5.34 6

lead() 1;
harmony(); 4;
quarterStep();

track lead() {
    track.instrument = pitched;
    D4*78@1.8 1
    A4*76@1.4 2
    G4*74@1.2 1.5
}

track harmony() {
    track.instrument = pitched;
    F4*60@2
    A4*60@2
    C5*60@2 2
    E4*60@1.5
    G4*60@1.5
}

// Same triggered note, tuned 50 cents higher.
track quarterStep() {
    track.instrument = quarter;
    D4*76@2 2
}
