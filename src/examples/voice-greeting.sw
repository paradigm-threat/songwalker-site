song.masterGainDb = 0.43;
song.peakCeilingDbtp = -1;

// One English pronunciation library serves all three voices.
const soft = Voice({ preset: "soft", overlap: "hold" });
const bright = Voice({ preset: "bright", release: "gate" });
const robot = Voice({ preset: "robot", overlap: "retrigger" });

song.beatsPerMinute = 85;
greeting() 6;
signal() 6;
answer();

track greeting() {
    track.instrument = soft;
    "Take a breath." 2.5
    // The one-beat overlap bends G4 up to D5 without a new attack.
    "Hel-"^G4@2 1
    "lo"^D5@2 2
}
track signal() {
    track.instrument = robot;
    "Signal received." 2.5
    // "hear" starts a new voice and bends from E4 down to A3.
    "We"^E4@2 1
    "hear"^A3@2 2
}
track answer() {
    track.instrument = bright;
    "The morning is here."@2.75 3
    // Separate notes let the bright voice sing both pitches directly.
    "Good"^E4@0.7 1
    "day"^G4@1.5 1.5
}
