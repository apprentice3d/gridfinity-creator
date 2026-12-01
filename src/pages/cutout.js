// The cutout bin page: a solid bin, and shapes cut into it. Shapes are added from the sidebar (rectangle, circle, or an
// outline imported from SVG), moved and resized on the sketch, and fine-tuned in the form of the selected shape.
import { CUTOUT_DEFAULTS, shapeContours } from '../geometry/cutout.js';
import { binDimensions, BIN_DEFAULTS } from '../geometry/bin.js';
import { SPEC, LIMITS } from '../geometry/spec.js';
import { generate } from '../worker/client.js';
import { Form, button, panel, store, stored } from '../ui/form.js';
import { HOLE_OPTIONS } from '../ui/fields.js';
import { Plan2D, insideContours } from '../ui/plan2d.js';
import { importSvg } from '../ui/svg-import.js';
import { exportButtons, grams, settings, size, view3D, viewPanel, workbench } from '../ui/workbench.js';

export const title = 'Cutout bin';
export const subtitle = 'A solid bin with pockets cut to the shape of what it holds';

const BIN_FIELDS = [
    { key: 'cellsX', label: 'Width', type: 'int', min: 1, max: LIMITS.binCells, unit: 'cells' },
    { key: 'cellsY', label: 'Depth', type: 'int', min: 1, max: LIMITS.binCells, unit: 'cells' },
    { key: 'heightUnits', label: 'Height', type: 'int', min: 2, max: LIMITS.heightUnits, unit: '× 7 mm' },
    { key: 'stackingLip', label: 'Stacking lip', type: 'bool' },
    { key: 'tolerance', label: 'Clearance around shapes', type: 'number', min: 0, max: 2, step: 0.1, unit: 'mm', hint: 'Added on every side, so the object drops in.' },
    { key: 'bottomHoles', label: 'Bottom holes', type: 'choice', options: HOLE_OPTIONS },
];

const SHAPE_FIELDS = [
    { key: 'width', label: 'Width', type: 'number', min: 2, max: 400, sliderMax: 200, step: 0.5, unit: 'mm' },
    { key: 'depth', label: 'Depth', type: 'number', min: 2, max: 400, sliderMax: 200, step: 0.5, unit: 'mm' },
    { key: 'cutDepth', label: 'Cut depth', type: 'number', min: 1, max: 140, sliderMax: 60, step: 0.5, unit: 'mm', hint: 'From the top of the walls. A floor of 1.2 mm always stays.' },
    { key: 'cornerRadius', label: 'Corner radius', type: 'number', min: 0, max: 50, step: 0.5, unit: 'mm', show: (v) => v.type === 'rect' },
    { key: 'rotation', label: 'Rotation', type: 'int', min: -180, max: 180, step: 5, unit: '°' },
    { key: 'x', label: 'Position x', type: 'number', min: -250, max: 250, step: 0.5, unit: 'mm' },
    { key: 'y', label: 'Position y', type: 'number', min: -250, max: 250, step: 0.5, unit: 'mm' },
];

const SNAP = 0.5; // mm

export function mount(root) {
    const values = stored('cutout', CUTOUT_DEFAULTS);
    let selectedId = values.shapes[0]?.id ?? null;
    let scene = null;
    const { sidebar, work } = workbench(root, { twoPanes: true });

    // The sidebar: the bin, then the shapes
    const binForm = settings(sidebar, [{ title: 'Bin', fields: BIN_FIELDS }], values, () => { redraw(); update(); });
    // Back to the default bin settings; the shapes stay
    const resetBin = () => {
        binForm.set(Object.fromEntries(BIN_FIELDS.map((f) => [f.key, structuredClone(CUTOUT_DEFAULTS[f.key])])));
        redraw();
        update();
    };
    const reset = button('Reset to defaults', resetBin);
    reset.title = 'The bin’s settings back to their defaults (the shapes stay)';
    reset.style.marginTop = '8px';
    binForm.panels[0].body.append(reset);

    const shapesPanel = panel('Shapes');
    sidebar.append(shapesPanel.element);
    const fileInput = Object.assign(document.createElement('input'), { type: 'file', accept: '.svg,image/svg+xml', hidden: true });
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        try {
            const { contours, width, depth } = await importSvg(file);
            addShape({ type: 'polygon', name: file.name.replace(/\.svg$/i, ''), contours, width, depth, cornerRadius: 0 });
        } catch (error) {
            sketch.setError(error.message);
        }
    });
    const addRow = document.createElement('div');
    addRow.className = 'button-row';
    addRow.style.marginTop = '0';
    addRow.append(
        button('+ Rectangle', () => addShape({ type: 'rect', width: 30, depth: 20, cornerRadius: 2 })),
        button('+ Circle', () => addShape({ type: 'circle', width: 25, depth: 25, cornerRadius: 0 })),
        button('+ SVG outline', () => fileInput.click()),
        fileInput,
    );
    const list = document.createElement('ul');
    list.className = 'item-list';
    list.style.marginTop = '12px';
    shapesPanel.body.append(addRow, list);

    const selectedPanel = panel('Selected shape');
    sidebar.append(selectedPanel.element);
    const shapeFormHost = document.createElement('div');
    const shapeForm = new Form(shapeFormHost, SHAPE_FIELDS, {}, (changed) => {
        const shape = selected();
        if (!shape) return;
        Object.assign(shape, changed);
        changedShapes();
    });
    const shapeButtons = document.createElement('div');
    shapeButtons.className = 'button-row';
    shapeButtons.append(
        button('Duplicate', () => {
            const s = selected();
            if (s) addShape({ ...structuredClone(s), x: s.x + 5, y: s.y - 5 });
        }),
        button('Delete', () => removeSelected(), 'danger'),
    );
    selectedPanel.body.append(shapeFormHost, shapeButtons);

    const help = document.createElement('div');
    help.className = 'message';
    help.innerHTML = 'Drag a shape to move it, its <b>corner handle</b> to resize it. <b>R</b> rotates by 15°, <b>Delete</b> removes it, the <b>arrows</b> nudge it by 1 mm.';
    selectedPanel.body.append(help);

    // The work area: the sketch and the 3D view
    const sketch = viewPanel(work, 'Sketch', 'plan');
    sketch.overlay.textContent = 'Top view, mm';
    const view = view3D(work);
    exportButtons(view, () => scene, (s) => s.parts[0].name);
    sketch.exports.append(button('Clear shapes', () => {
        values.shapes = [];
        selectedId = null;
        changedShapes();
    }, 'danger'));

    function selected() {
        return values.shapes.find((s) => s.id === selectedId) ?? null;
    }

    function addShape(shape) {
        const id = Math.max(0, ...values.shapes.map((s) => s.id)) + 1;
        values.shapes.push({ x: 0, y: 0, rotation: 0, cutDepth: 10, ...shape, id });
        selectedId = id;
        changedShapes();
    }

    function removeSelected() {
        values.shapes = values.shapes.filter((s) => s.id !== selectedId);
        selectedId = values.shapes.at(-1)?.id ?? null;
        changedShapes();
    }

    function changedShapes() {
        refreshList();
        redraw();
        update();
    }

    function refreshList() {
        list.innerHTML = '';
        for (const s of values.shapes) {
            const li = document.createElement('li');
            li.className = s.id === selectedId ? 'selected' : '';
            const name = s.type === 'rect' ? 'Rectangle' : s.type === 'circle' ? 'Circle' : (s.name || 'Outline');
            li.textContent = `${name} ${s.width} × ${s.depth}`;
            const depth = document.createElement('span');
            depth.className = 'count';
            depth.textContent = `${s.cutDepth} mm deep`;
            li.append(depth);
            li.addEventListener('click', () => {
                selectedId = s.id;
                refreshList();
                redraw();
            });
            list.append(li);
        }
        if (!values.shapes.length) list.innerHTML = '<li class="message">No shapes yet: add one.</li>';
        shapesPanel.note.textContent = String(values.shapes.length);
        const s = selected();
        selectedPanel.element.hidden = !s;
        if (s) shapeForm.set(s);
    }

    // The sketch: the bin, its walls, its cells, and the shapes
    const plan = new Plan2D(sketch.host, { draw: drawSketch, pointer: sketchPointer() });

    function binOutline() {
        const dim = binDimensions({ ...BIN_DEFAULTS, ...values });
        return { ...dim, wall: values.wallThickness ?? 1.2 };
    }

    function drawSketch(ctx, p) {
        const b = binOutline();
        const w = b.width / 2, d = b.depth / 2;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        p.roundRect(-w, -d, w, d, SPEC.binCornerRadius);
        ctx.fillStyle = '#d7dbe0';
        ctx.fill();
        ctx.strokeStyle = '#2a2e35';
        ctx.stroke();
        // The inside of the walls, where the cuts can go
        ctx.beginPath();
        p.roundRect(-w + b.wall, -d + b.wall, w - b.wall, d - b.wall, SPEC.binCornerRadius - b.wall);
        ctx.fillStyle = '#eef0f2';
        ctx.fill();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = 'rgba(134,140,149,.8)';
        ctx.stroke();
        // The cells, as a reference
        ctx.beginPath();
        for (let i = 1; i < values.cellsX; i++) p.path([[-w + i * SPEC.pitch - 0.25, -d], [-w + i * SPEC.pitch - 0.25, d]], false);
        for (let j = 1; j < values.cellsY; j++) p.path([[-w, -d + j * SPEC.pitch - 0.25], [w, -d + j * SPEC.pitch - 0.25]], false);
        ctx.strokeStyle = 'rgba(134,140,149,.45)';
        ctx.stroke();
        ctx.setLineDash([]);

        for (const s of values.shapes) {
            const isSelected = s.id === selectedId;
            ctx.beginPath();
            for (const c of shapeContours(s)) p.path(c);
            ctx.fillStyle = isSelected ? 'rgba(31,95,174,.35)' : 'rgba(31,95,174,.18)';
            ctx.fill('evenodd');
            ctx.lineWidth = isSelected ? 2 : 1.2;
            ctx.strokeStyle = isSelected ? '#1f5fae' : 'rgba(31,95,174,.8)';
            ctx.stroke();
            p.text(`${s.cutDepth}`, [s.x, s.y], { size: 11, color: '#164580' });
            if (isSelected) {
                const [hx, hy] = p.toScreen(handlePosition(s));
                ctx.fillStyle = '#fff';
                ctx.strokeStyle = '#1f5fae';
                ctx.lineWidth = 2;
                ctx.fillRect(hx - 5, hy - 5, 10, 10);
                ctx.strokeRect(hx - 5, hy - 5, 10, 10);
            }
        }
        p.text(`${Math.round(b.width * 10) / 10} mm`, [0, -d - 9 / p.scale - 4], { size: 11, color: '#5b616a' });
    }

    // The resize handle: the shape's back-right corner, turned with the shape
    function handlePosition(s) {
        const a = (s.rotation * Math.PI) / 180;
        const [u, v] = [s.width / 2, s.depth / 2];
        return [s.x + u * Math.cos(a) - v * Math.sin(a), s.y + u * Math.sin(a) + v * Math.cos(a)];
    }

    function sketchPointer() {
        let drag = null;
        const snap = (v) => Math.round(v / SNAP) * SNAP;
        return {
            down(pt) {
                const s = selected();
                if (s) {
                    const h = handlePosition(s);
                    if (Math.hypot(pt[0] - h[0], pt[1] - h[1]) * plan.scale < 9) {
                        drag = { mode: 'resize', shape: s };
                        return;
                    }
                }
                // Top-most shape under the pointer
                const hit = [...values.shapes].reverse().find((shape) => insideContours(pt, shapeContours(shape)));
                selectedId = hit?.id ?? null;
                drag = hit ? { mode: 'move', shape: hit, offset: [pt[0] - hit.x, pt[1] - hit.y] } : null;
                refreshList();
                redraw();
            },
            move(pt) {
                if (!drag) {
                    const s = selected();
                    const h = s && handlePosition(s);
                    plan.canvas.style.cursor = h && Math.hypot(pt[0] - h[0], pt[1] - h[1]) * plan.scale < 9 ? 'nwse-resize'
                        : values.shapes.some((shape) => insideContours(pt, shapeContours(shape))) ? 'move' : 'default';
                    return;
                }
                const s = drag.shape;
                if (drag.mode === 'move') {
                    s.x = snap(pt[0] - drag.offset[0]);
                    s.y = snap(pt[1] - drag.offset[1]);
                } else {
                    // Distance from the centre, in the shape's own (turned) axes
                    const a = (-s.rotation * Math.PI) / 180;
                    const dx = pt[0] - s.x, dy = pt[1] - s.y;
                    s.width = Math.max(2, snap(2 * Math.abs(dx * Math.cos(a) - dy * Math.sin(a))));
                    s.depth = Math.max(2, snap(2 * Math.abs(dx * Math.sin(a) + dy * Math.cos(a))));
                    if (s.type === 'circle' && !s.ellipse) s.depth = s.width; // circles stay round
                }
                shapeForm.set(s);
                redraw();
                update();
            },
            up() {
                if (drag) refreshList();
                drag = null;
            },
        };
    }

    function redraw() {
        const b = binOutline();
        plan.setBounds({ minX: -b.width / 2 - 6, maxX: b.width / 2 + 6, minY: -b.depth / 2 - 12, maxY: b.depth / 2 + 6 });
    }

    // Keyboard: R, Delete, arrows (not while typing in a field)
    function onKey(e) {
        if (e.target.closest?.('input, textarea')) return;
        const s = selected();
        if (!s) return;
        const nudge = e.shiftKey ? 5 : 1;
        const moves = { ArrowLeft: [-nudge, 0], ArrowRight: [nudge, 0], ArrowUp: [0, nudge], ArrowDown: [0, -nudge] };
        if (moves[e.key]) {
            s.x += moves[e.key][0];
            s.y += moves[e.key][1];
        } else if (e.key === 'r' || e.key === 'R') {
            s.rotation = ((s.rotation + (e.shiftKey ? -15 : 15) + 540) % 360) - 180;
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
            removeSelected();
            e.preventDefault();
            return;
        } else return;
        e.preventDefault();
        shapeForm.set(s);
        changedShapes();
    }
    document.addEventListener('keydown', onKey);

    async function update() {
        store('cutout', values);
        view.setBusy(true);
        try {
            const next = await generate('cutout', structuredClone(values));
            if (!next) return;
            scene = next;
            view.viewer.setScene(scene);
            const { width, depth, height, volume, ms } = scene.info;
            view.setFigures([['Size', size(width, depth, height)], ['Solid', grams(volume)], ['Built in', `${ms} ms`]]);
            view.setError(null);
        } catch (error) {
            view.setError(error.message, { label: 'Reset to defaults', run: resetBin });
        } finally {
            view.setBusy(false);
        }
    }

    refreshList();
    redraw();
    update();
    return () => document.removeEventListener('keydown', onKey);
}
