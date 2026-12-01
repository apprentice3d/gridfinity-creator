// The Gridfinity standard, as numbers. Every generator reads its dimensions from here, so the parts fit together.
// Sources: Zack Freedman's original design and the community specification (https://gridfinity.xyz/specification/).
// All values are in millimetres. Z is up, and z = 0 is the bottom of a bin (or of a baseplate).

export const SPEC = Object.freeze({
    // The grid
    pitch: 42,              // one grid cell is 42 x 42 mm
    heightUnit: 7,          // bin heights are multiples of 7 mm
    clearance: 0.5,         // a bin is 0.5 mm smaller than its cells: a 1 x 1 bin is 41.5 x 41.5 mm

    // The bin's outside
    binCornerRadius: 3.75,  // the corner radius of the 41.5 mm outline

    // The foot under each cell of a bin, from the bottom up: a 45° chamfer, a vertical band, a bigger 45° chamfer
    foot: Object.freeze({
        bottomChamfer: 0.8,
        vertical: 1.8,
        topChamfer: 2.15,
        height: 4.75,       // 0.8 + 1.8 + 2.15
    }),

    // The baseplate's socket, from the top down: the mirror image of the foot, slightly shallower
    socket: Object.freeze({
        topChamfer: 2.15,
        vertical: 1.8,
        bottomChamfer: 0.7,
        height: 4.65,       // 2.15 + 1.8 + 0.7
        cornerRadius: 4,    // the corner radius of the 42 mm opening
    }),

    // The stacking lip on top of a bin's walls: its inside has the socket's profile, so another bin stacks on it
    lip: Object.freeze({
        topChamfer: 0.7,
        vertical: 1.8,
        bottomChamfer: 1.9,
        height: 4.4,        // 0.7 + 1.8 + 1.9
        depth: 2.6,         // how far the lip reaches inside the outer wall: 0.7 + 1.9
    }),

    // Magnets and screws, at the 4 corners of every cell, 26 mm apart (13 mm from the cell's centre)
    holeOffset: 13,
    magnet: Object.freeze({ diameter: 6.5, depth: 2.4 }),   // for 6 x 2 mm disc magnets
    screw: Object.freeze({ diameter: 3, depth: 6 }),        // for M3 screws
});

// Sensible limits for the inputs, so nobody asks the browser for a 100 x 100 bin by accident
export const LIMITS = Object.freeze({
    binCells: 10,
    heightUnits: 20,
    compartments: 10,
    baseplateCells: 40,
});

/** The outside size of a bin of `cells` grid cells, in mm: 42 x cells - 0.5 */
export function binSize(cells) {
    return cells * SPEC.pitch - SPEC.clearance;
}

/** The centres of `count` cells along one axis, for a part centred on 0: e.g. 3 cells -> [-42, 0, 42] */
export function cellCentres(count) {
    return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * SPEC.pitch);
}
