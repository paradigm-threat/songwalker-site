// Synthetic MIDI only. The lead crosses the tempo change at tick 480.
export const midiFixture = () => {
    const chunk = (name, bytes) => [
        ...Buffer.from(name), ...[24, 16, 8, 0].map(shift => (bytes.length >>> shift) & 0xff), ...bytes,
    ];
    return Uint8Array.from([
        ...chunk('MThd', [0, 1, 0, 3, 1, 224]),
        ...chunk('MTrk', [
            0, 255, 81, 3, 7, 161, 32,
            131, 96, 255, 81, 3, 15, 66, 64,
            0, 255, 88, 4, 3, 2, 24, 8,
            0, 255, 47, 0,
        ]),
        ...chunk('MTrk', [
            0, 255, 3, 4, ...Buffer.from('Lead'),
            0, 194, 81,
            129, 112, 146, 69, 90,
            120, 178, 64, 127,
            129, 62, 226, 28, 74,
            129, 42, 130, 69, 0,
            120, 178, 64, 0,
            0, 255, 47, 0,
        ]),
        ...chunk('MTrk', [
            120, 148, 60, 75,
            134, 72, 132, 60, 0,
            0, 255, 47, 0,
        ]),
    ]);
};
