// The settings of each generator, as form fields (see form.js). Shared between the single-part pages and the editor.
import { LIMITS } from '../geometry/spec.js';

export const HOLE_OPTIONS = [['none', 'None'], ['magnet', 'Magnets'], ['screw', 'Screws'], ['magnet+screw', 'Both']];

export const BIN_SIZE_FIELDS = [
    { key: 'cellsX', label: 'Width', type: 'int', min: 1, max: LIMITS.binCells, unit: 'cells' },
    { key: 'cellsY', label: 'Depth', type: 'int', min: 1, max: LIMITS.binCells, unit: 'cells' },
];

export const BIN_HEIGHT_FIELDS = [
    { key: 'heightUnits', label: 'Height', type: 'int', min: 2, max: LIMITS.heightUnits, unit: '× 7 mm' },
    { key: 'stackingLip', label: 'Stacking lip', type: 'bool', hint: 'A rim on top that the next bin stacks on.' },
];

export const BIN_INSIDE_FIELDS = [
    { key: 'compartmentsX', label: 'Compartments across', type: 'int', min: 1, max: LIMITS.compartments },
    { key: 'compartmentsY', label: 'Compartments deep', type: 'int', min: 1, max: LIMITS.compartments },
    { key: 'dividerHeight', label: 'Divider height', type: 'int', min: 10, max: 100, step: 5, unit: '%', show: (v) => v.compartmentsX * v.compartmentsY > 1 },
    { key: 'scoopRadius', label: 'Scoop', type: 'number', min: 0, max: 25, step: 1, unit: 'mm', hint: 'A rounded ramp at the front of each row: small parts slide out. 0 = none.' },
    { key: 'labelTab', label: 'Label tab', type: 'bool', hint: 'A ledge at the back of each row, for a label.' },
    { key: 'labelDepth', label: 'Label tab depth', type: 'number', min: 6, max: 25, step: 1, unit: 'mm', show: (v) => v.labelTab },
];

/** Hexagonal windows through a bin's outside walls: for big bins of bulky things (see bin.js). */
export const BIN_HONEYCOMB_FIELDS = [
    { key: 'honeycomb', label: 'Honeycomb walls', type: 'bool', hint: 'Hexagonal windows through the outside walls: less plastic, less printing time. Small parts fall through, and the walls are weaker: for big bins, with walls of 1.6 mm or more.' },
    { key: 'honeyCell', label: 'Hole size', type: 'number', min: 4, max: 30, step: 0.5, unit: 'mm', show: (v) => v.honeycomb, hint: 'Across the flats.' },
    { key: 'honeyRib', label: 'Rib width', type: 'number', min: 1.2, max: 6, step: 0.1, unit: 'mm', show: (v) => v.honeycomb, hint: 'The material between two holes.' },
    { key: 'honeyBorder', label: 'Solid border', type: 'number', min: 2, max: 20, step: 0.5, unit: 'mm', show: (v) => v.honeycomb, hint: 'Left solid at the floor, the lip and the corners.' },
];

export const BIN_BUILD_FIELDS = [
    { key: 'wallThickness', label: 'Wall thickness', type: 'number', min: 0.8, max: 3, step: 0.05, unit: 'mm', hint: '1.2 mm is 3 lines of a 0.4 mm nozzle.' },
    { key: 'floorThickness', label: 'Floor thickness', type: 'number', min: 0.6, max: 4, step: 0.1, unit: 'mm' },
    { key: 'dividerThickness', label: 'Divider thickness', type: 'number', min: 0.8, max: 3, step: 0.05, unit: 'mm' },
    { key: 'bottomHoles', label: 'Bottom holes', type: 'choice', options: HOLE_OPTIONS, hint: '6 × 2 mm magnets and/or M3 screws, at the corners of each cell.' },
];

export const BASEPLATE_SIZE_FIELDS = [
    { key: 'sizeMode', label: 'Size from', type: 'choice', options: [['cells', 'Grid cells'], ['drawer', 'Drawer size']] },
    { key: 'cellsX', label: 'Width', type: 'int', min: 1, max: LIMITS.baseplateCells, unit: 'cells', show: (v) => v.sizeMode === 'cells' },
    { key: 'cellsY', label: 'Depth', type: 'int', min: 1, max: LIMITS.baseplateCells, unit: 'cells', show: (v) => v.sizeMode === 'cells' },
    { key: 'drawerWidth', label: 'Drawer width', type: 'number', min: 43, max: 1500, sliderMax: 800, step: 1, unit: 'mm', show: (v) => v.sizeMode === 'drawer' },
    { key: 'drawerDepth', label: 'Drawer depth', type: 'number', min: 43, max: 1500, sliderMax: 800, step: 1, unit: 'mm', show: (v) => v.sizeMode === 'drawer' },
    { key: 'fitClearance', label: 'Play in the drawer', type: 'number', min: 0, max: 5, step: 0.5, unit: 'mm', show: (v) => v.sizeMode === 'drawer', hint: 'In total on each axis, so the plate drops in.' },
    { key: 'alignX', label: 'Grid position, left to right', type: 'choice', options: [['start', 'Left'], ['center', 'Centre'], ['end', 'Right']], show: (v) => v.sizeMode === 'drawer' },
    { key: 'alignY', label: 'Grid position, front to back', type: 'choice', options: [['start', 'Front'], ['center', 'Centre'], ['end', 'Back']], show: (v) => v.sizeMode === 'drawer' },
];

export const BASEPLATE_BOTTOM_FIELDS = [
    { key: 'bottom', label: 'Bottom', type: 'choice', options: [['open', 'Open frame'], ['flat', 'Flat floor']], hint: 'Magnets and screws need a floor: they add one.' },
    { key: 'bottomThickness', label: 'Floor thickness', type: 'number', min: 1, max: 8, step: 0.2, unit: 'mm', show: (v) => v.bottom === 'flat' || v.magnets || v.screws },
    { key: 'magnets', label: 'Magnet pockets', type: 'bool' },
    { key: 'screws', label: 'Screw holes', type: 'bool', hint: 'Countersunk, in the middle of each cell, to fix the plate.' },
    { key: 'lightweight', label: 'Lighter floor', type: 'bool', show: (v) => (v.bottom === 'flat' || v.magnets) && !v.screws && !v.honeycomb, hint: 'Cuts the middle of each cell out of the floor.' },
    { key: 'honeycomb', label: 'Honeycomb floor', type: 'bool', show: (v) => v.bottom === 'flat' || v.magnets || v.screws, hint: 'Hexagonal holes all over the floor: lighter than a square cut, and quicker to print. Magnet pockets, screw holes and the seams between pieces stay whole.' },
    { key: 'honeyCell', label: 'Hole size', type: 'number', min: 4, max: 30, step: 0.5, unit: 'mm', show: (v) => v.honeycomb && (v.bottom === 'flat' || v.magnets || v.screws), hint: 'Across the flats.' },
    { key: 'honeyRib', label: 'Rib width', type: 'number', min: 1.2, max: 6, step: 0.1, unit: 'mm', show: (v) => v.honeycomb && (v.bottom === 'flat' || v.magnets || v.screws), hint: 'The material between two holes.' },
    { key: 'honeyBorder', label: 'Solid border', type: 'number', min: 2, max: 20, step: 0.5, unit: 'mm', show: (v) => v.honeycomb && (v.bottom === 'flat' || v.magnets || v.screws), hint: 'Left solid along the plate’s edge.' },
];

export const BASEPLATE_PRINT_FIELDS = [
    { key: 'split', label: 'Split for the printer', type: 'bool', hint: 'Cuts a plate bigger than the bed into pieces. The bed is in the printer settings (the gear in the header).' },
    { key: 'connectors', label: 'Joints', type: 'choice', options: [['dovetail', 'Dovetails'], ['none', 'None']], show: (v) => v.split, hint: 'Dovetail tabs on the seams lock the pieces together.' },
    { key: 'jointClearance', label: 'Joint clearance', type: 'number', min: 0, max: 0.8, step: 0.05, unit: 'mm', show: (v) => v.split && v.connectors === 'dovetail' },
];
