// Frère Jacques. Traditional round, adapted in C from C.-M. Widor,
// Vieilles chansons pour les petits enfants (first published 1883), pp. 18–19.
// Score: https://www.gutenberg.org/files/42711/42711-h/images/page-18.jpg
//        https://www.gutenberg.org/files/42711/42711-h/images/page-19.jpg
library("Vowels", "./songwalker-vowels/index.json", "@VOWEL_INDEX_SHA256@");
const narrator = Voice({preset: "soft", gain: 0.75, release: "natural"});
const choir = Choir({ah: "Vowels/Ah", oh: "Vowels/Oh", ooh: "Vowels/Ooh"});
const room = Reverb({roomSize: 0.30, damping: 0.74, mix: 0.13});

song.beatsPerMinute = 88;
song.peakCeilingDbtp = -1;
song.endMode = 'tail';

call() 8
round() 8
round()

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

    "Ooh"^G4@0.47 0.5 "Ooh"^A4@0.47 0.5 "Ooh"^G4@0.47 0.5 "Ooh"^F4@0.47 0.5
    "Ooh"^E4@0.93 1 "Ooh"^C4@0.93 1
    "Ooh"^G4@0.47 0.5 "Ooh"^A4@0.47 0.5 "Ooh"^G4@0.47 0.5 "Ooh"^F4@0.47 0.5
    "Ooh"^E4@0.93 1 "Ooh"^C4@0.93 1

    "Oh"^C4@0.93 1 "Oh"^G3@0.93 1 "Oh"^C4@1.95 2
    "Oh"^C4@0.93 1 "Oh"^G3@0.93 1 "Oh"^C4@2.25 2.25
}
