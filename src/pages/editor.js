// The layout editor: plan a whole drawer. The grid comes from the baseplate settings (cells, or a drawer's size); bins
// are drawn on the plan with the mouse, moved and resized there, and set up in the sidebar. The 3D view shows the
// baseplate and every bin in place, and the downloads give each different part once, with how many to print.
//
// The layout is plain data, saved in the browser:
//   { baseplate: { ...baseplate settings }, newBin: { ...settings for new bins }, bins: [{ id, x, y, w, d, ...bin settings }] }
// x, y, w, d are in cells, from the front-left cell (x to the right, y to the back).

import { BASEPLATE_DEFAULTS, baseplatePlan } from '../geometry/baseplate.js';
import { BIN_DEFAULTS } from '../geometry/bin.js';
import { autoFill, canPlace } from '../geometry/planning.js';
import { SPEC, LIMITS } from '../geometry/spec.js';
import { generate } from '../worker/client.js';
import { Form, button, panel, store, stored } from '../ui/form.js';
import { BASEPLATE_BOTTOM_FIELDS, BASEPLATE_PRINT_FIELDS, BASEPLATE_SIZE_FIELDS, BIN_HEIGHT_FIELDS, BIN_HONEYCOMB_FIELDS, BIN_INSIDE_FIELDS, HOLE_OPTIONS } from '../ui/fields.js';
import { Plan2D } from '../ui/plan2d.js';
import { BIN_PALETTE } from '../ui/viewer.js';
import { exportButtons, grams, settings, size, view3D, viewPanel, workbench } from '../ui/workbench.js';
import { printLayout, usableBed } from '../geometry/printlayout.js';
import { onPrinterChange, printerBed } from '../ui/printer-settings.js';

export const title = 'Layout editor';
export const subtitle = 'Plan a drawer: draw bins on the grid, print the parts list';

const BIN_SETTINGS = ['heightUnits', 'stackingLip', 'compartmentsX', 'compartmentsY', 'dividerHeight', 'scoopRadius', 'labelTab', 'labelDepth', 'bottomHoles', 'honeycomb', 'honeyCell', 'honeyRib', 'honeyBorder'];
const pick = (object, keys) => Object.fromEntries(keys.map((k) => [k, object[k]]));

const DEFAULTS = {
    baseplate: { ...BASEPLATE_DEFAULTS, cellsX: 6, cellsY: 4 },
    newBin: pick({ ...BIN_DEFAULTS, heightUnits: 6 }, BIN_SETTINGS),
    autoFillW: 2,
    autoFillD: 2,
    bins: [
        { id: 1, x: 0, y: 0, w: 2, d: 1, ...pick(BIN_DEFAULTS, BIN_SETTINGS), heightUnits: 6, compartmentsX: 2 },
        { id: 2, x: 2, y: 0, w: 1, d: 2, ...pick(BIN_DEFAULTS, BIN_SETTINGS), heightUnits: 6, scoopRadius: 12 },
        { id: 3, x: 0, y: 1, w: 2, d: 3, ...pick(BIN_DEFAULTS, BIN_SETTINGS), heightUnits: 3, labelTab: true, compartmentsY: 2 },
        { id: 4, x: 3, y: 0, w: 3, d: 2, ...pick(BIN_DEFAULTS, BIN_SETTINGS), heightUnits: 6 },
    ],
};

const SELECTED_BIN_FIELDS = [
    { key: 'w', label: 'Width', type: 'int', min: 1, max: LIMITS.binCells, unit: 'cells' },
    { key: 'd', label: 'Depth', type: 'int', min: 1, max: LIMITS.binCells, unit: 'cells' },
    ...BIN_HEIGHT_FIELDS,
    ...BIN_INSIDE_FIELDS,
    { key: 'bottomHoles', label: 'Bottom holes', type: 'choice', options: HOLE_OPTIONS },
    ...BIN_HONEYCOMB_FIELDS,
];
const NEW_BIN_FIELDS = SELECTED_BIN_FIELDS.slice(2);

export function mount(root) {
    const layout = stored('editor', DEFAULTS);
    let selectedId = null;
    let scene = null;
    let colors = new Map(); // bin id -> colour, the same as in the 3D view
    let grid = gridOf(layout.baseplate);
    const { sidebar, work } = workbench(root, { twoPanes: true });

    // Sidebar 1: the drawer and the baseplate
    settings(sidebar, [
        { title: 'Drawer', fields: BASEPLATE_SIZE_FIELDS },
        { title: 'Baseplate', fields: [...BASEPLATE_BOTTOM_FIELDS, ...BASEPLATE_PRINT_FIELDS], collapsed: true },
    ], layout.baseplate, () => {
        grid = gridOf(layout.baseplate);
        changed();
    });

    // Sidebar 2: the selected bin, or the settings of the next bin drawn
    const binPanel = panel('New bins');
    sidebar.append(binPanel.element);
    const binHint = document.createElement('div');
    binHint.className = 'message';
    binHint.innerHTML = '<b>Drag</b> on empty cells to draw a bin. Click a bin to select it, drag it to move it, drag its <b>corner handle</b> to resize it. <b>Delete</b> removes it, the <b>arrows</b> move it, <b>D</b> duplicates it.';
    const newForm = new Form(document.createElement('div'), NEW_BIN_FIELDS, layout.newBin, (values) => {
        Object.assign(layout.newBin, values);
        store('editor', layout);
    });
    const binForm = new Form(document.createElement('div'), SELECTED_BIN_FIELDS, {}, (values, key) => {
        const bin = selected();
        if (!bin) return;
        if ((key === 'w' || key === 'd') && !canPlace({ ...bin, ...values }, layout.bins, grid.cellsX, grid.cellsY, bin.id)) {
            binForm.set(bin); // doesn't fit there: keep the old size
            return;
        }
        Object.assign(bin, values);
        changed();
    });
    const binButtons = document.createElement('div');
    binButtons.className = 'button-row';
    binButtons.append(
        button('Reset', () => {
            // The selected bin's settings back to their defaults; its place and size stay
            const bin = selected();
            if (!bin) return;
            Object.assign(bin, pick(BIN_DEFAULTS, BIN_SETTINGS));
            changed();
        }),
        button('Duplicate', () => duplicate()),
        button('Use for new bins', () => {
            Object.assign(layout.newBin, pick(selected(), BIN_SETTINGS));
            newForm.set(layout.newBin);
            store('editor', layout);
        }),
        button('Delete', () => removeSelected(), 'danger'),
    );
    binPanel.body.append(newForm.container, binForm.container, binButtons, binHint);

    // Sidebar 3: tools
    const tools = panel('Fill', { collapsed: false });
    sidebar.append(tools.element);
    const fillForm = new Form(document.createElement('div'), [
        { key: 'autoFillW', label: 'Biggest bin, width', type: 'int', min: 1, max: LIMITS.binCells, unit: 'cells' },
        { key: 'autoFillD', label: 'Biggest bin, depth', type: 'int', min: 1, max: LIMITS.binCells, unit: 'cells' },
    ], layout, (values) => {
        Object.assign(layout, values);
        store('editor', layout);
    });
    const toolButtons = document.createElement('div');
    toolButtons.className = 'button-row';
    toolButtons.append(
        button('Fill empty cells', () => {
            const rects = autoFill(validBins(), grid.cellsX, grid.cellsY, layout.autoFillW, layout.autoFillD);
            for (const r of rects) layout.bins.push({ id: nextId(), ...r, ...structuredClone(layout.newBin) });
            changed();
        }, 'primary'),
        button('Remove all bins', () => {
            layout.bins = [];
            selectedId = null;
            changed();
        }, 'danger'),
    );
    const fillHint = document.createElement('div');
    fillHint.className = 'message';
    fillHint.style.marginTop = '10px';
    fillHint.textContent = 'Fills every free cell with bins of the "new bins" settings, the biggest that fit first.';
    tools.body.append(fillForm.container, toolButtons, fillHint);

    // Sidebar 4: what to print
    const partsPanel = panel('To print');
    sidebar.append(partsPanel.element);

    // The work area
    const planView = viewPanel(work, 'Plan', 'plan');
    // "As printed" lays the plate pieces and the bins flat on print beds of the printer settings' size (the gear in the header)
    const bed = () => printerBed();
    const view = view3D(work, '3D preview', { printLayout: (parts) => printLayout(parts, bed()) });
    view.viewer.onPick = (id) => select(id);
    // The 3MF follows the 3D view: the drawer assembled, or the parts as printed
    exportButtons(view, () => view.shown(), () => `Gridfinity layout ${grid.cellsX}x${grid.cellsY}`, { perBed: true });
    // The bed (or the settings of the slicer) changed in the printer settings: split and lay out again
    const stopListening = onPrinterChange(() => update());
    planView.exports.append(button('Reset layout', () => {
        // Back to the starting layout: saved, then the page mounts again with it
        if (!confirm('Replace this layout with the default one? Your parts and settings here will be lost.')) return;
        store('editor', DEFAULTS);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
    }));
    planView.exports.append(button('Fit 3D', () => view.viewer.fit()));
    let plan = null; // the 2D plan, created at the end (it draws at once, with the functions below)

    function gridOf(baseplate) {
        try {
            return baseplatePlan(baseplate);
        } catch (error) {
            return { cellsX: 1, cellsY: 1, padding: { left: 0, right: 0, front: 0, back: 0 }, pieces: [], splitX: [1], splitY: [1], width: 42, depth: 42, error: error.message };
        }
    }

    const nextId = () => Math.max(0, ...layout.bins.map((b) => b.id)) + 1;
    const selected = () => layout.bins.find((b) => b.id === selectedId) ?? null;
    const fits = (b) => canPlace(b, [], grid.cellsX, grid.cellsY);
    const validBins = () => layout.bins.filter(fits);

    function select(id) {
        selectedId = id;
        refreshSidebar();
        view.viewer.select(id);
        plan?.redraw();
    }

    function duplicate() {
        const bin = selected();
        if (!bin) return;
        // The first free place, scanning from the front-left
        for (let y = 0; y < grid.cellsY; y++) {
            for (let x = 0; x < grid.cellsX; x++) {
                const copy = { ...structuredClone(bin), id: nextId(), x, y };
                if (canPlace(copy, layout.bins, grid.cellsX, grid.cellsY)) {
                    layout.bins.push(copy);
                    selectedId = copy.id;
                    changed();
                    return;
                }
            }
        }
        planView.setError('No free place for a copy');
    }

    function removeSelected() {
        layout.bins = layout.bins.filter((b) => b.id !== selectedId);
        selectedId = null;
        changed();
    }

    function refreshSidebar() {
        const bin = selected();
        binPanel.title.textContent = bin ? 'Selected bin' : 'New bins';
        binPanel.note.textContent = bin ? `${bin.w} × ${bin.d} × ${bin.heightUnits}` : '';
        newForm.container.hidden = Boolean(bin);
        binForm.container.hidden = !bin;
        binButtons.hidden = !bin;
        binHint.hidden = Boolean(bin);
        if (bin) binForm.set(bin);
        refreshParts();
    }

    function refreshParts() {
        const list = document.createElement('ul');
        list.className = 'item-list';
        const outside = layout.bins.length - validBins().length;
        partsPanel.body.innerHTML = '';
        if (scene) {
            for (const part of scene.parts) {
                const li = document.createElement('li');
                const swatch = document.createElement('span');
                swatch.className = 'swatch';
                swatch.style.background = part.role === 'bin' ? hex(colors.get(part.ids[0])) : '#b9bec6';
                const count = document.createElement('span');
                count.className = 'count';
                count.textContent = `× ${part.instances.length}`;
                li.append(swatch, part.name, count);
                if (part.ids) li.addEventListener('click', () => select(part.ids[0]));
                list.append(li);
            }
        }
        partsPanel.body.append(list);
        partsPanel.note.textContent = scene ? `${scene.parts.reduce((n, p) => n + p.instances.length, 0)} parts` : '';
        if (outside > 0) {
            const warning = document.createElement('div');
            warning.className = 'message';
            warning.innerHTML = `<b>${outside}</b> bin${outside > 1 ? 's are' : ' is'} outside the grid (in red on the plan) and left out. `;
            warning.append(button('Remove them', () => {
                layout.bins = validBins();
                changed();
            }, 'danger'));
            partsPanel.body.append(warning);
        }
    }

    // The plan: the plate, its cells, the cuts between printed pieces, and the bins

    const cellX = (x) => (x - grid.cellsX / 2) * SPEC.pitch; // a cell column -> mm
    const cellY = (y) => (y - grid.cellsY / 2) * SPEC.pitch;
    const toCell = ([x, y]) => [Math.floor(x / SPEC.pitch + grid.cellsX / 2), Math.floor(y / SPEC.pitch + grid.cellsY / 2)];

    let preview = null; // the rectangle being drawn, moved or resized: { x, y, w, d, ok }

    function drawPlan(ctx, p) {
        const { padding } = grid;
        const x0 = cellX(0) - padding.left, x1 = cellX(grid.cellsX) + padding.right;
        const y0 = cellY(0) - padding.front, y1 = cellY(grid.cellsY) + padding.back;

        // The drawer (when sized from one), then the plate
        if (layout.baseplate.sizeMode === 'drawer') {
            const dw = layout.baseplate.drawerWidth / 2, dd = layout.baseplate.drawerDepth / 2;
            const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
            ctx.beginPath();
            p.roundRect(cx - dw, cy - dd, cx + dw, cy + dd, 0);
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle = 'rgba(91,97,106,.7)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.setLineDash([]);
        }
        ctx.beginPath();
        p.roundRect(x0, y0, x1, y1, SPEC.socket.cornerRadius);
        ctx.fillStyle = '#cfd3d8';
        ctx.fill();
        ctx.strokeStyle = '#5b616a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        for (let i = 0; i < grid.cellsX; i++) {
            for (let j = 0; j < grid.cellsY; j++) {
                ctx.beginPath();
                p.roundRect(cellX(i) + 2.2, cellY(j) + 2.2, cellX(i + 1) - 2.2, cellY(j + 1) - 2.2, 2);
                ctx.fillStyle = '#eef0f2';
                ctx.fill();
            }
        }
        // The bins
        for (const bin of layout.bins) {
            const moving = preview && preview.id === bin.id;
            drawBin(p, moving ? { ...bin, ...preview } : bin, {
                fill: fits(bin) ? hex(colors.get(bin.id) ?? 0x9aa3ad) : '#c0392b',
                selected: bin.id === selectedId,
                ghost: moving && !preview.ok,
            });
        }
        if (preview && preview.id === undefined) {
            ctx.beginPath();
            p.roundRect(cellX(preview.x) + 1, cellY(preview.y) + 1, cellX(preview.x + preview.w) - 1, cellY(preview.y + preview.d) - 1, 3.75);
            ctx.fillStyle = preview.ok ? 'rgba(31,95,174,.25)' : 'rgba(192,57,43,.25)';
            ctx.fill();
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle = preview.ok ? '#1f5fae' : '#c0392b';
            ctx.stroke();
            ctx.setLineDash([]);
            p.text(`${preview.w} × ${preview.d}`, [cellX(preview.x + preview.w / 2), cellY(preview.y + preview.d / 2)], { size: 13 });
        }
        // The seams between printed pieces, over the bins (the plate is cut there, the bins aren't)
        ctx.beginPath();
        let col = 0;
        for (const n of grid.splitX.slice(0, -1)) { col += n; p.path([[cellX(col), y0], [cellX(col), y1]], false); }
        let row = 0;
        for (const n of grid.splitY.slice(0, -1)) { row += n; p.path([[x0, cellY(row)], [x1, cellY(row)]], false); }
        ctx.setLineDash([8, 5]);
        ctx.strokeStyle = '#c77d12';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);

        p.text(`${grid.cellsX} × ${grid.cellsY} cells · ${Math.round(grid.width)} × ${Math.round(grid.depth)} mm`, [(x0 + x1) / 2, y0 - 14 / p.scale - 4], { size: 11, color: '#5b616a' });
    }

    function drawBin(p, bin, { fill, selected: isSelected, ghost }) {
        const ctx = p.ctx;
        const bx0 = cellX(bin.x) + 1, by0 = cellY(bin.y) + 1, bx1 = cellX(bin.x + bin.w) - 1, by1 = cellY(bin.y + bin.d) - 1;
        ctx.globalAlpha = ghost ? 0.45 : 1;
        ctx.beginPath();
        p.roundRect(bx0, by0, bx1, by1, SPEC.binCornerRadius);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = isSelected ? 3 : 1.2;
        ctx.strokeStyle = isSelected ? '#f0a23b' : 'rgba(20,23,28,.55)';
        ctx.stroke();
        // Compartments
        ctx.beginPath();
        for (let i = 1; i < bin.compartmentsX; i++) { const x = bx0 + ((bx1 - bx0) * i) / bin.compartmentsX; p.path([[x, by0 + 2], [x, by1 - 2]], false); }
        for (let j = 1; j < bin.compartmentsY; j++) { const y = by0 + ((by1 - by0) * j) / bin.compartmentsY; p.path([[bx0 + 2, y], [bx1 - 2, y]], false); }
        ctx.strokeStyle = 'rgba(255,255,255,.75)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        // The label, smaller in narrow bins, left out when even that doesn't fit
        const label = `${bin.w}×${bin.d}×${bin.heightUnits}`;
        const room = (bx1 - bx0) * p.scale - 6;
        ctx.font = '700 12px "Avenir Next", "Segoe UI", system-ui, sans-serif';
        const fontSize = Math.min(12, Math.floor((12 * room) / ctx.measureText(label).width));
        if (fontSize >= 8) p.text(label, [(bx0 + bx1) / 2, (by0 + by1) / 2], { size: fontSize, color: '#fff' });
        if (isSelected) {
            const [hx, hy] = p.toScreen([bx1, by1]);
            ctx.fillStyle = '#fff';
            ctx.strokeStyle = '#f0a23b';
            ctx.lineWidth = 2;
            ctx.fillRect(hx - 6, hy - 6, 12, 12);
            ctx.strokeRect(hx - 6, hy - 6, 12, 12);
        }
        ctx.globalAlpha = 1;
    }

    function onHandle(pt, bin) {
        const [hx, hy] = plan.toScreen([cellX(bin.x + bin.w) - 1, cellY(bin.y + bin.d) - 1]);
        const [px, py] = plan.toScreen(pt);
        return Math.abs(px - hx) < 9 && Math.abs(py - hy) < 9;
    }

    function planPointer() {
        let drag = null;
        const binAt = ([cx, cy]) => layout.bins.find((b) => cx >= b.x && cx < b.x + b.w && cy >= b.y && cy < b.y + b.d);
        return {
            down(pt) {
                planView.setError(null);
                const cell = toCell(pt);
                const current = selected();
                if (current && onHandle(pt, current)) {
                    drag = { mode: 'resize', bin: current };
                    return;
                }
                const hit = binAt(cell);
                if (hit) {
                    select(hit.id);
                    drag = { mode: 'move', bin: hit, offset: [cell[0] - hit.x, cell[1] - hit.y], start: cell };
                } else if (cell[0] >= 0 && cell[1] >= 0 && cell[0] < grid.cellsX && cell[1] < grid.cellsY) {
                    drag = { mode: 'draw', start: cell, hadSelection: selectedId !== null };
                    preview = { x: cell[0], y: cell[1], w: 1, d: 1, ok: canPlace({ x: cell[0], y: cell[1], w: 1, d: 1 }, layout.bins, grid.cellsX, grid.cellsY) };
                    plan.redraw();
                }
            },
            move(pt) {
                const cell = toCell(pt);
                if (!drag) {
                    const current = selected();
                    plan.canvas.style.cursor = current && onHandle(pt, current) ? 'nwse-resize' : binAt(cell) ? 'move' : 'crosshair';
                    return;
                }
                let rect;
                if (drag.mode === 'draw') {
                    const [sx, sy] = drag.start;
                    rect = { x: Math.min(sx, cell[0]), y: Math.min(sy, cell[1]), w: Math.abs(cell[0] - sx) + 1, d: Math.abs(cell[1] - sy) + 1 };
                    preview = { ...rect, ok: canPlace(rect, layout.bins, grid.cellsX, grid.cellsY) };
                } else if (drag.mode === 'move') {
                    rect = { ...drag.bin, x: cell[0] - drag.offset[0], y: cell[1] - drag.offset[1] };
                    preview = { id: drag.bin.id, x: rect.x, y: rect.y, ok: canPlace(rect, layout.bins, grid.cellsX, grid.cellsY, drag.bin.id) };
                } else {
                    // The handle is the back-right corner, but y grows towards the back: the corner cell is (x + w - 1, y + d - 1)
                    rect = { ...drag.bin, w: Math.max(1, cell[0] - drag.bin.x + 1), d: Math.max(1, cell[1] - drag.bin.y + 1) };
                    preview = { id: drag.bin.id, w: rect.w, d: rect.d, ok: canPlace(rect, layout.bins, grid.cellsX, grid.cellsY, drag.bin.id) };
                }
                plan.redraw();
            },
            up() {
                if (!drag) return;
                const p = preview;
                preview = null;
                if (drag.mode === 'draw' && p) {
                    const isClick = p.w === 1 && p.d === 1;
                    if (isClick && drag.hadSelection) select(null); // a click on an empty cell first deselects
                    else if (p.ok) {
                        const bin = { id: nextId(), x: p.x, y: p.y, w: p.w, d: p.d, ...structuredClone(layout.newBin) };
                        layout.bins.push(bin);
                        selectedId = bin.id;
                        changed();
                    }
                } else if (p?.ok && (drag.mode === 'move' || drag.mode === 'resize')) {
                    const { ok, id, ...rect } = p;
                    Object.assign(drag.bin, rect);
                    changed();
                }
                drag = null;
                plan.redraw();
            },
        };
    }

    function fitPlan() {
        const { padding } = grid;
        const extra = layout.baseplate.sizeMode === 'drawer' ? 4 : 0;
        const w = Math.max(grid.cellsX * SPEC.pitch + padding.left + padding.right, layout.baseplate.sizeMode === 'drawer' ? layout.baseplate.drawerWidth : 0);
        const d = Math.max(grid.cellsY * SPEC.pitch + padding.front + padding.back, layout.baseplate.sizeMode === 'drawer' ? layout.baseplate.drawerDepth : 0);
        const cx = (padding.right - padding.left) / 2, cy = (padding.back - padding.front) / 2;
        plan.setBounds({ minX: cx - w / 2 - extra, maxX: cx + w / 2 + extra, minY: cy - d / 2 - 14 - extra, maxY: cy + d / 2 + extra });
    }

    function onKey(e) {
        if (e.target.closest?.('input, textarea, dialog')) return;
        const bin = selected();
        if (e.key === 'Escape') return select(null);
        if (!bin) return;
        const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
        if (moves[e.key]) {
            const rect = { ...bin, x: bin.x + moves[e.key][0], y: bin.y + moves[e.key][1] };
            if (canPlace(rect, layout.bins, grid.cellsX, grid.cellsY, bin.id)) {
                Object.assign(bin, rect);
                changed();
            }
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
            removeSelected();
        } else if (e.key === 'd' || e.key === 'D') {
            duplicate();
        } else return;
        e.preventDefault();
    }
    document.addEventListener('keydown', onKey);

    function changed() {
        store('editor', layout);
        fitPlan();
        refreshSidebar();
        update();
    }

    async function update() {
        planView.setError(grid.error ?? null);
        view.setBusy(true);
        try {
            const next = await generate('layout', { baseplate: { ...layout.baseplate, maxPrintX: usableBed(bed()).width, maxPrintY: usableBed(bed()).depth }, bins: structuredClone(validBins()) });
            if (!next) return;
            scene = next;
            // The same colour per bin shape as the 3D view: the palette, in the order of the bin parts
            colors = new Map();
            scene.parts.filter((p) => p.role === 'bin').forEach((part, i) => {
                for (const id of part.ids) colors.set(id, BIN_PALETTE[i % BIN_PALETTE.length]);
            });
            view.show(scene);
            view.viewer.select(selectedId);
            const { width, depth, volume, pieces, bins, ms } = scene.info;
            const tallest = Math.max(0, ...scene.parts.map((p) => p.mesh.bounds.max[2] + (p.instances[0]?.[2] ?? 0)));
            const beds = printLayout(scene.parts, bed()).beds.length;
            view.setFigures([['Drawer', size(width, depth, tallest)], ['Plate pieces', pieces], ['Bins', bins], ['Print beds', beds], ['Solid', grams(volume)], ['Built in', `${ms} ms`]]);
            view.setError(null);
            refreshParts();
            plan.redraw();
        } catch (error) {
            view.setError(error.message);
        } finally {
            view.setBusy(false);
        }
    }

    plan = new Plan2D(planView.host, { draw: drawPlan, pointer: planPointer() });
    fitPlan();
    refreshSidebar();
    update();
    return () => {
        stopListening();
        document.removeEventListener('keydown', onKey);
    };
}

const hex = (color) => `#${color.toString(16).padStart(6, '0')}`;
