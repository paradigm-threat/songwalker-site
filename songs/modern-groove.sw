song.timing = "explicit";
library("ModernEssentials", "./sound-bank/6857ac9313da259cf30fbdfde29a122dcd706aab81966f04e3089039894f17c9/index.json", "6857ac9313da259cf30fbdfde29a122dcd706aab81966f04e3089039894f17c9");
track.beatsPerMinute = 104;
song.chorusMix = 0.09;
song.roomMix = 0.055;
const bass = loadPreset("ModernEssentials/Round Sub");
const keys = loadPreset("ModernEssentials/Wide Poly");
const pluck = loadPreset("ModernEssentials/Glass Pluck");
section() 4;
section() 4;
track section() { bassPart(); chords(); detail(); }
track bassPart() { track.instrument = bass; A2*67@0.8 1 E2*63@0.6 1 G2*63@0.8 1 D2*61@0.7 1 }
track chords() { track.instrument = keys; C4*45@1.7 E4*42@1.7 2 D4*45@1.7 F4*42@1.7 2 }
track detail() { track.instrument = pluck; 0.5 E5*52@0.34 1.5 C5*45@0.3 1 G4*49@0.6 1 }
