// The bin page: one bin, its settings in the sidebar, the 3D preview, STL and 3MF downloads.
import { BIN_DEFAULTS } from '../geometry/bin.js';
import { generate } from '../worker/client.js';
import { button, store, stored } from '../ui/form.js';
import { BIN_BUILD_FIELDS, BIN_HEIGHT_FIELDS, BIN_HONEYCOMB_FIELDS, BIN_INSIDE_FIELDS, BIN_SIZE_FIELDS } from '../ui/fields.js';
import { exportButtons, grams, settings, size, view3D, workbench } from '../ui/workbench.js';

export const title = 'Bin';
export const subtitle = 'A storage bin: size, height, compartments, scoop and label';

const PRINT_BED = 256; // mm: warn when a bin is bigger than the bed

export function mount(root) {
    const values = stored('bin', BIN_DEFAULTS);
    const { sidebar, work } = workbench(root);
    const view = view3D(work);
    let scene = null;

    const form = settings(sidebar, [
        { title: 'Size', fields: [...BIN_SIZE_FIELDS, ...BIN_HEIGHT_FIELDS] },
        { title: 'Inside', fields: BIN_INSIDE_FIELDS },
        { title: 'Honeycomb', fields: BIN_HONEYCOMB_FIELDS, collapsed: true },
        { title: 'Build', fields: BIN_BUILD_FIELDS, collapsed: true },
    ], values, update);
    const reset = button('Reset to defaults', () => {
        form.set(structuredClone(BIN_DEFAULTS));
        update();
    });
    reset.style.alignSelf = 'flex-start';
    sidebar.append(reset);

    exportButtons(view, () => scene, (s) => s.parts[0].name);

    async function update() {
        store('bin', values);
        view.setBusy(true);
        try {
            const next = await generate('bin', { ...values });
            if (!next) return; // a newer change is on its way
            scene = next;
            view.viewer.setScene(scene);
            const { width, depth, height, volume, triangles, ms } = scene.info;
            view.setFigures([['Size', size(width, depth, height)], ['Solid', grams(volume)], ['Triangles', triangles.toLocaleString('en-US')], ['Built in', `${ms} ms`]]);
            view.setError(Math.max(width, depth) > PRINT_BED ? `Bigger than a ${PRINT_BED} mm print bed` : null);
        } catch (error) {
            view.setError(error.message, { label: 'Reset to defaults', run: () => reset.click() });
        } finally {
            view.setBusy(false);
        }
    }
    update();
    return () => {};
}
