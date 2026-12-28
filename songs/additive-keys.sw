song.timing = "explicit";
library("ModernEssentials", "./sound-bank/6857ac9313da259cf30fbdfde29a122dcd706aab81966f04e3089039894f17c9/index.json", "6857ac9313da259cf30fbdfde29a122dcd706aab81966f04e3089039894f17c9");
track.beatsPerMinute = 96;
song.delayMix = 0.10;
song.delayBeats = 0.75;
song.delayFeedback = 0.35;
const organ = loadPreset("ModernEssentials/Warm Organ");
const bell = loadPreset("ModernEssentials/Glass Bell");
section() 4;
section() 4;
track section() { harmony(); bells(); }
track harmony() { track.instrument = organ; F3*44@1.8 A3*41@1.8 2 D3*43@1.8 G3*41@1.8 2 }
track bells() { track.instrument = bell; C5*42@0.5 1.5 G5*32@0.5 1.5 E5*35@0.7 1 }
