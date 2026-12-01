// The exporters write files a slicer can read. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { toSTL } from '../src/export/stl.js';
import { to3MF } from '../src/export/threemf.js';

// One triangle
const mesh = { positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]), indices: new Uint32Array([0, 1, 2]), bounds: { min: [0, 0, 0], max: [10, 10, 0] } };

test('a binary STL has 84 bytes of header and count, then 50 bytes per triangle', () => {
    const bytes = toSTL(mesh);
    assert.equal(bytes.length, 84 + 50);
    const view = new DataView(bytes.buffer);
    assert.equal(view.getUint32(80, true), 1);
    assert.equal(view.getFloat32(84 + 8, true), 1); // the normal is +z
});

test('a 3MF holds the model, with one build item per instance', () => {
    const files = unzipSync(to3MF([{ name: 'Bin <2x1>', mesh, instances: [[0, 0, 0], [42, 0, 0]] }]));
    assert.ok(files['[Content_Types].xml'] && files['_rels/.rels']);
    const model = strFromU8(files['3D/3dmodel.model']);
    assert.match(model, /name="Bin &lt;2x1&gt;"/);
    assert.equal((model.match(/<item /g) || []).length, 2);
    assert.equal((model.match(/<vertex /g) || []).length, 3);
});

// ---- A 3MF with a plate for each print bed (the layout Elegoo Slicer, OrcaSlicer and Bambu Studio read) ----
import { plateColumns, plateOrigin, to3MFPlates } from '../src/export/threemf.js';

test('plates are laid out as the slicers do: the columns of Bambu Studio, 20 % apart, rows going down', () => {
    // Read off a project of 14 plates saved by Elegoo Slicer 1.5.3.5: 4 columns, plate 2 at x = 307.2 for a 256 bed
    assert.deepEqual([1, 2, 3, 4, 5, 9, 10, 14].map(plateColumns), [1, 2, 2, 2, 3, 3, 4, 4]);
    assert.deepEqual(plateOrigin(0, 14, 256, 256), [0, 0]);
    assert.deepEqual(plateOrigin(1, 14, 256, 256).map((v) => +v.toFixed(1)), [307.2, 0]);
    assert.deepEqual(plateOrigin(3, 14, 256, 256).map((v) => +v.toFixed(1)), [921.6, 0]);
    assert.deepEqual(plateOrigin(4, 14, 256, 256).map((v) => +v.toFixed(1)), [0, -307.2]);
    assert.deepEqual(plateOrigin(2, 3, 200, 100).map((v) => +v.toFixed(1)), [0, -120]); // 3 plates: 2 columns, the third below the first
});

test('a 3MF with plates: every instance is on its plate, at its place on that bed, and the files agree', () => {
    const part = (name, instances, beds) => ({ name, mesh, instances, beds });
    const files = unzipSync(to3MFPlates([
        part('Tray <2x3>', [[10, 20, 0], [100, 20, 0], [30, 40, 0]], [0, 1, 2]),
        part('Keeper', [[5, 5, 0], [6, 6, 0]], [1, 1]),
    ], 3, { bedWidth: 100, bedDepth: 100 }));
    const model = strFromU8(files['3D/3dmodel.model']);
    const config = strFromU8(files['Metadata/model_settings.config']);
    assert.match(model, /BambuStudio:3mfVersion/);
    assert.equal((config.match(/<plate>/g) || []).length, 3);
    // the objects are wrappers with a component each, whose mesh is in its own file, listed in the relationships
    const objectFiles = Object.keys(files).filter((n) => n.startsWith('3D/Objects/'));
    assert.equal(objectFiles.length, 2);
    for (const f of objectFiles) assert.ok(strFromU8(files['3D/_rels/3dmodel.model.rels']).includes(`/${f}`));
    assert.equal((model.match(/<component /g) || []).length, 2);
    // build items: x, y are the bed's origin (plate 2 is 120 on, plate 3 is below plate 1) plus the place on the bed
    const items = [...model.matchAll(/<item objectid="(\d+)"[^>]*transform="([^"]*)"/g)].map((m) => ({ id: m[1], t: m[2].split(' ').map(Number) }));
    assert.deepEqual(items.map((i) => i.t.slice(9, 12)), [[10, 20, 0], [220, 20, 0], [30, -80, 0], [125, 5, 0], [126, 6, 0]].map((p) => p.map((v) => v)));
    // the plates list the instances: object_id = the wrapper, instance_id = its place among that object's items
    const plates = config.split('<plate>').slice(1).map((p) => [...p.matchAll(/object_id" value="(\d+)"\/>\s*<metadata key="instance_id" value="(\d+)"/g)].map((m) => `${m[1]}.${m[2]}`));
    assert.deepEqual(plates, [['2.0'], ['2.1', '4.0', '4.1'], ['2.2']]);
    assert.match(config, /name" value="Tray &lt;2x3&gt;"/);
});

// ---- The slicer must take the file for its own, and may bring the user's settings ----
import { SLICER_APPLICATION } from '../src/export/threemf.js';
import { projectNotes, readSlicerProject } from '../src/ui/slicer-project.js';
import { strToU8, zipSync } from 'fflate';

const projectOf = (settings, app = 'ElegooSlicer-1.5.3.5') => zipSync({ '3D/3dmodel.model': strToU8(`<model><metadata name="Application">${app}</metadata><metadata name="OrcaSlicer">2.4.2</metadata></model>`), ...(settings ? { 'Metadata/project_settings.config': strToU8(JSON.stringify(settings)) } : {}) }).buffer;

test('the plates file says it comes from the slicer family, with a version no newer than any release has', () => {
    // Elegoo Slicer reads the plates only from a file it takes for its own: `Application` starts with its name, and the version is
    // not newer than the one installed. (A file from "another vendor" is split up and arranged again, plates ignored.)
    assert.match(SLICER_APPLICATION, /^ElegooSlicer-\d+\.\d+\.\d+\.\d+$/);
    const files = unzipSync(to3MFPlates([{ name: 'A', mesh, instances: [[0, 0, 0]], beds: [0] }], 1));
    assert.ok(strFromU8(files['3D/3dmodel.model']).includes(`<metadata name="Application">${SLICER_APPLICATION}</metadata>`));
    assert.equal(files['Metadata/project_settings.config'], undefined, 'no settings unless the user gave them');
});

test('the file takes the name and version of the user’s own slicer, when it is known', () => {
    const one = [{ name: 'A', mesh, instances: [[0, 0, 0]], beds: [0] }];
    const model = (options) => strFromU8(unzipSync(to3MFPlates(one, 1, options))['3D/3dmodel.model']);
    assert.ok(model({ application: 'ElegooSlicer-1.6.0.2', orcaVersion: '2.5.0' }).includes('<metadata name="Application">ElegooSlicer-1.6.0.2</metadata>'));
    assert.ok(model({ application: 'ElegooSlicer-1.6.0.2', orcaVersion: '2.5.0' }).includes('<metadata name="OrcaSlicer">2.5.0</metadata>'));
    assert.ok(model({ application: 'BambuStudio-02.05.00.66' }).includes('<metadata name="Application">BambuStudio-02.05.00.66</metadata>'));
    assert.ok(!model({ application: 'BambuStudio-02.05.00.66' }).includes('name="OrcaSlicer"'));
    assert.ok(model({}).includes(`<metadata name="Application">${SLICER_APPLICATION}</metadata>`));
});

test('the slice info of the user’s slicer (its client version) goes in with its settings, and only with them', () => {
    const one = [{ name: 'A', mesh, instances: [[0, 0, 0]], beds: [0] }];
    const info = '<config><header><header_item key="X-BBL-Client-Version" value="01.05.03.05"/></header></config>';
    const withSettings = unzipSync(to3MFPlates(one, 1, { projectSettings: '{}', sliceInfo: info }));
    assert.equal(strFromU8(withSettings['Metadata/slice_info.config']), info);
    assert.equal(unzipSync(to3MFPlates(one, 1, { sliceInfo: info }))['Metadata/slice_info.config'], undefined);
});

test('the settings of the user’s slicer go into the file, as they were', () => {
    const settings = '{"printable_area":["0x0","256x0","256x256","0x256"],"printer_settings_id":"Elegoo Centauri Carbon 2 0.4 nozzle"}';
    const files = unzipSync(to3MFPlates([{ name: 'A', mesh, instances: [[0, 0, 0]], beds: [0] }], 1, { projectSettings: settings }));
    assert.equal(strFromU8(files['Metadata/project_settings.config']), settings);
});

test('a slicer project gives its printer, its bed and its settings text; anything else says what is wrong', () => {
    const project = readSlicerProject(projectOf({ printable_area: ['0x0', '256x0', '256x256', '0x256'], printer_settings_id: 'Elegoo Centauri Carbon 2 0.4 nozzle' }), 'my.3mf');
    assert.equal(project.name, 'my.3mf');
    assert.equal(project.bedWidth, 256);
    assert.equal(project.bedDepth, 256);
    assert.equal(project.label, 'Elegoo Centauri Carbon 2 0.4 nozzle, 256 × 256 mm');
    assert.equal(JSON.parse(project.config).printer_settings_id, 'Elegoo Centauri Carbon 2 0.4 nozzle');
    // the slicer's own name and version, to write into our file: the window refuses an older one ("generated by an old version")
    assert.equal(project.application, 'ElegooSlicer-1.5.3.5');
    assert.equal(project.orcaVersion, '2.4.2');
    assert.equal(project.sliceInfo, null, 'none in this project');
    // a bed that does not start at the origin: its size
    assert.equal(readSlicerProject(projectOf({ printable_area: ['-10x-5', '190x-5', '190x95', '-10x95'] })).bedWidth, 200);
    assert.throws(() => readSlicerProject(new TextEncoder().encode('not a zip').buffer), /not a 3MF/);
    assert.throws(() => readSlicerProject(projectOf(null)), /No printer settings/);
    assert.throws(() => readSlicerProject(projectOf({ printer_model: 'x' })), /no bed size/);
});

test('a project with settings changed from its profile is reported, so a calibration file does not slip in', () => {
    const calibration = JSON.stringify({ print_settings_id: '0.20mm Standard', filament_settings_id: ['Elegoo PLA+', 'Elegoo PETG'], different_settings_to_system: ['', 'nozzle_temperature;nozzle_temperature_initial_layer', 'nozzle_temperature;nozzle_temperature_initial_layer', ''] });
    assert.deepEqual(projectNotes(calibration), { profile: '0.20mm Standard, Elegoo PLA+', modified: ['nozzle temperature', 'nozzle temperature initial layer'] });
    assert.deepEqual(projectNotes(JSON.stringify({ print_settings_id: '0.12mm Fine' })), { profile: '0.12mm Fine', modified: [] });
    assert.deepEqual(projectNotes('not json'), { profile: null, modified: [] });
});
