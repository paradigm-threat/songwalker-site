song.timing = "explicit";
library("ModernEssentials", "./sound-bank/6857ac9313da259cf30fbdfde29a122dcd706aab81966f04e3089039894f17c9/index.json", "6857ac9313da259cf30fbdfde29a122dcd706aab81966f04e3089039894f17c9");
track.beatsPerMinute = 46;
track.tuningPitch = 432;
song.chorusMix = 0.045;
song.roomMix = 0.07;
const tide = loadPreset("ModernEssentials/Tidal Pad");
const air = loadPreset("ModernEssentials/Cloud Choir");
bed() 16;
bed() 16;
track bed() { floor(); halo(); }
track floor() { track.instrument = tide; A2*26@16 16 }
track halo() { track.instrument = air; E3*23@9 A3*24@9 8 C4*22@9 E3*21@9 8 }
