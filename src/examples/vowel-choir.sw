// Twinkle, Twinkle, Little Star. Traditional tune, adapted in C from
// "Ah! vous dirai-je, maman", C.-M. Widor, Vieilles chansons pour les petits
// enfants (first published 1883), p. 39.
// Score: https://www.gutenberg.org/files/42711/42711-h/images/page-39.jpg
library("Vowels", "./songwalker-vowels/index.json", "@VOWEL_INDEX_SHA256@");
const choir = Choir({
    ah: "Vowels/Ah",
    oh: "Vowels/Oh",
    ooh: "Vowels/Ooh"
});
const room = Reverb({roomSize: 0.42, damping: 0.72, mix: 0.16});

song.beatsPerMinute = 78;
song.peakCeilingDbtp = -1;
song.endMode = 'tail';

melody() 0
harmony()

track melody() {
    track.instrument = choir;
    track.effects = [room];
    track.gain = 0.82;

    "Ah"^C4@0.95 1 "Ah"^C4@0.95 1 "Ah"^G4@0.95 1 "Ah"^G4@0.95 1
    "Ah"^A4@0.95 1 "Ah"^A4@0.95 1 "Ah"^G4@2 2
    "Oh"^F4@0.95 1 "Oh"^F4@0.95 1 "Oh"^E4@0.95 1 "Oh"^E4@0.95 1
    "Oh"^D4@0.95 1 "Oh"^D4@0.95 1 "Oh"^C4@2 2

    "Ooh"^G4@0.95 1 "Ooh"^G4@0.95 1 "Ooh"^F4@0.95 1 "Ooh"^F4@0.95 1
    "Ooh"^E4@0.95 1 "Ooh"^E4@0.95 1 "Ooh"^D4@2 2
    "Ooh"^G4@0.95 1 "Ooh"^G4@0.95 1 "Ooh"^F4@0.95 1 "Ooh"^F4@0.95 1
    "Ooh"^E4@0.95 1 "Ooh"^E4@0.95 1 "Ooh"^D4@2 2

    "Ah"^C4@0.95 1 "Ah"^C4@0.95 1 "Ah"^G4@0.95 1 "Ah"^G4@0.95 1
    "Ah"^A4@0.95 1 "Ah"^A4@0.95 1 "Ah"^G4@2 2
    "Oh"^F4@0.95 1 "Oh"^F4@0.95 1 "Oh"^E4@0.95 1 "Oh"^E4@0.95 1
    "Oh"^D4@0.95 1 "Oh"^D4@0.95 1 "Ooh"^C4@2.5 2.5
}

track harmony() {
    track.instrument = choir;
    track.effects = [room];
    track.gain = 0.26;

    // The Ah melody enters over a sustained Ooh and keeps its own vowel.
    "Ooh"^G3@4 4 "Ooh"^F3@2 2 "Ooh"^E3@2 2
    "Ah"^F3@2 2 "Ah"^G3@2 2 "Ah"^B3@2 2 "Ah"^G3@2 2

    "Oh"^E3@2 2 "Oh"^F3@2 2 "Oh"^G3@4 4
    "Oh"^E3@2 2 "Oh"^F3@2 2 "Oh"^G3@4 4

    "Ooh"^G3@4 4 "Ooh"^F3@2 2 "Ooh"^E3@2 2
    "Ah"^F3@2 2 "Ah"^G3@2 2 "Ah"^B3@2 2 "Ah"^G3@2.5 2.5
}
