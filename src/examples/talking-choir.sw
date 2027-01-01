// Frère Jacques. Traditional round, adapted in C from C.-M. Widor,
// Vieilles chansons pour les petits enfants (first published 1883), pp. 18–19.
// Score: https://www.gutenberg.org/files/42711/42711-h/images/page-18.jpg
//        https://www.gutenberg.org/files/42711/42711-h/images/page-19.jpg
library("Vowels", "./songwalker-vowels/v2/index.json", "@VOWEL_INDEX_SHA256@");
const narrator = Voice({preset: "soft", gain: 0.75, release: "natural"});
const choir = Choir({
    ah: "Vowels/Ah",
    oh: "Vowels/Oh",
    ooh: "Vowels/Ooh",
    oo: "Vowels/Ooh",
    rrr: "Vowels/Rrr",
    mmm: "Vowels/Mmm"
});
const room = Reverb({roomSize: 0.30, damping: 0.74, mix: 0.13});

song.beatsPerMinute = 88;
song.peakCeilingDbtp = -1;
song.endMode = 'tail';

call() 8
bass() 0
round() 8
round() 33
closing()

track call() {
    track.instrument = narrator;
    // Speak the words, then sing them on the first four notes of the round.
    "Are you sleeping?" 3
    "Are"^C4@0.9 1 "you"^D4@0.9 1 "sleep-"^E4@0.9 1 "ing"^C4@1 1
    1
}

track round() {
    track.instrument = choir;
    track.effects = [room];
    track.gain = 0.68;

    "Ah"^C4@0.93 1 "Ah"^D4@0.93 1 "Ah"^E4@0.93 1 "Ah"^C4@0.93 1
    "Ah"^C4@0.93 1 "Ah"^D4@0.93 1 "Ah"^E4@0.93 1 "Ah"^C4@0.93 1

    "Oh"^E4@0.93 1 "Oh"^F4@0.93 1 "Oh"^G4@1.95 2
    "Oh"^E4@0.93 1 "Oh"^F4@0.93 1 "Oh"^G4@1.95 2

    "Oh"^G4@0.47 0.5 "Oh"^A4@0.47 0.5 "Oh"^G4@0.47 0.5 "Oh"^F4@0.47 0.5
    "Oh"^E4@0.93 1 "Oh"^C4@0.93 1
    "Oh"^G4@0.47 0.5 "Oh"^A4@0.47 0.5 "Oh"^G4@0.47 0.5 "Oh"^F4@0.47 0.5
    "Oh"^E4@0.93 1 "Oh"^C4@0.93 1

    "Oh"^C4@0.93 1 "Oh"^G3@0.93 1 "Oh"^C4@1.95 2
    "Mmm"^C4@0.93 1 "Mmm"^G3@0.93 1 "Oh"^C4@2.25 2.25
}

track bass() {
    track.instrument = choir;
    track.effects = [room];
    track.gain = 0.40;

    // A low straight-tone oo under the sung round.
    "Ooh"^C3*62@5.75 6 "Ooh"^G2*56@1.8 2
    "Ooh"^C3*60@5.75 6 "Ooh"^G2*56@1.8 2
    "Ooh"^C3*60@5.75 6 "Ooh"^G2*54@1.8 2
    "Ooh"^C3*57@5.75 6 "Ooh"^G2*51@1.8 2
    "Ooh"^C3*54@6 8
}

track closing() {
    track.instrument = choir;
    track.gain = 0.64;
    // The two consonants answer on the final bell pitches.
    "Rrr"^G2*58@0.9 1
    "Mmm"^C3*68@1.8 2
}
