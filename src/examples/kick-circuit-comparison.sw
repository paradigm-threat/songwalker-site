// The first four beats use a sampled hit. The next four use live synthesis.
library("Machine", "./songwalker-808/v1/index.json", "@RETRO_MACHINE_SHA256@");
library("Audition", "./songwalker-audition/v1/index.json", "@AUDITION_INDEX_SHA256@");
const sampleKit = loadPreset("Machine/Analog 808");
const liveKick = loadPreset("Audition/808 Live Sub Kick");
song.beatsPerMinute = 102;
song.masterGainDb = 3;
song.peakCeilingDbtp = -1;
song.endMode = "tail";

sampled() 4
synthesized() 4
sampled() 4
synthesized() 4

track sampled() {
    track.instrument = sampleKit;
    C2*100@.6 1.5 C2*81@.32 1/2 C2*100@.6 1.5 C2*88@.28 1/2
}

track synthesized() {
    track.instrument = liveKick;
    G1*100@.6 1.5 G1*81@.32 1/2 G1*100@.6 1.5 G1*88@.28 1/2
}
