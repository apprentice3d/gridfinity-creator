// The baseplate page: a grid of cells, or a plate fitted to a drawer, split into pieces for the printer.
import { BASEPLATE_DEFAULTS } from '../geometry/baseplate.js';
import { generate } from '../worker/client.js';
import { button, panel, store, stored } from '../ui/form.js';
import { BASEPLATE_BOTTOM_FIELDS, BASEPLATE_PRINT_FIELDS, BASEPLATE_SIZE_FIELDS } from '../ui/fields.js';
import { exportButtons, grams, mm, settings, size, view3D, workbench } from '../ui/workbench.js';
import { onPrinterChange, printerBed } from '../ui/printer-settings.js';
import { usableBed } from '../geometry/printlayout.js';

export const title = 'Baseplate';
export const subtitle = 'The grid the bins sit on, fitted to a drawer and split for the printer';

export function mount(root) {
    const values = stored('baseplate', BASEPLATE_DEFAULTS);
    const { sidebar, work } = workbench(root);
    const view = view3D(work);
    let scene = null;

    const form = settings(sidebar, [
        { title: 'Size', fields: BASEPLATE_SIZE_FIELDS },
        { title: 'Bottom', fields: BASEPLATE_BOTTOM_FIELDS },
        { title: 'Printing', fields: BASEPLATE_PRINT_FIELDS },
    ], values, update);

    // What the planner decided: the grid, the padding, the pieces
    const plan = panel('Plan');
    sidebar.append(plan.element);
    const reset = button('Reset to defaults', () => {
        form.set(structuredClone(BASEPLATE_DEFAULTS));
        update();
    });
    reset.style.alignSelf = 'flex-start';
    sidebar.append(reset);

    exportButtons(view, () => scene, (s) => `Baseplate ${s.info.cellsX}x${s.info.cellsY}`);

    async function update() {
        store('baseplate', values);
        view.setBusy(true);
        try {
            const usable = usableBed(printerBed()); // the printer's bed, less the areas it keeps clear
            const next = await generate('baseplate', { ...values, maxPrintX: usable.width, maxPrintY: usable.depth });
            if (!next) return;
            scene = next;
            view.viewer.setScene(scene);
            const { width, depth, height, volume, cellsX, cellsY, pieces, ms } = scene.info;
            view.setFigures([['Grid', `${cellsX} × ${cellsY}`], ['Size', size(width, depth, height)], ['Pieces', pieces], ['Solid', grams(volume)], ['Built in', `${ms} ms`]]);
            view.setError(null);
            showPlan(scene);
        } catch (error) {
            view.setError(error.message, { label: 'Reset to defaults', run: () => reset.click() });
        } finally {
            view.setBusy(false);
        }
    }

    function showPlan(s) {
        const { padding, splitX, splitY } = s.plan;
        const pad = [padding.left, padding.right, padding.front, padding.back];
        plan.note.textContent = `${s.info.pieces} piece${s.info.pieces > 1 ? 's' : ''}`;
        plan.body.innerHTML = `
            <div class="message">
                <b>${s.info.cellsX} × ${s.info.cellsY}</b> cells of 42 mm, <b>${mm(s.info.width)} × ${mm(s.info.depth)}</b> in all.<br>
                Padding: ${pad.some((v) => v > 0) ? `left ${mm(padding.left)}, right ${mm(padding.right)}, front ${mm(padding.front)}, back ${mm(padding.back)}` : 'none'}.<br>
                ${s.info.pieces > 1 ? `Split in <b>${splitX.join(' + ')}</b> columns and <b>${splitY.join(' + ')}</b> rows of cells.` : 'Prints in one piece.'}
            </div>
            <ul class="item-list"></ul>`;
        const list = plan.body.querySelector('ul');
        for (const part of s.parts) {
            const li = document.createElement('li');
            const b = part.mesh.bounds;
            li.textContent = part.name;
            const dims = document.createElement('span');
            dims.className = 'count';
            dims.textContent = `${Math.round(b.max[0] - b.min[0])} × ${Math.round(b.max[1] - b.min[1])}`;
            li.append(dims);
            list.append(li);
        }
    }

    // The bed is the printer's: when it changes in the printer settings, split again
    const stopListening = onPrinterChange(() => update());
    update();
    return () => stopListening();
}
