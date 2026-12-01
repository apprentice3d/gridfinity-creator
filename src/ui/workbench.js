// The layout every page shares: a sidebar of settings panels, and a work area with the 3D view (and, for the two
// editors, a 2D plan beside it). The 3D view has a toolbar (camera, edges, as printed) and a status bar (the part's
// figures, and the export buttons).

import { Viewer } from './viewer.js';
import { Form, button, panel } from './form.js';
import { download } from '../export/download.js';
import { to3MF, to3MFPlates, to3MFZip, toSTLZip } from '../export/threemf.js';
import { bedScenes, plateParts } from '../geometry/printlayout.js';
import { onPrinterChange, openPrinterDialog, printerBed } from './printer-settings.js';
import { toSTL } from '../export/stl.js';


export function workbench(root, { twoPanes = false } = {}) {
    root.innerHTML = '';
    const element = document.createElement('div');
    element.className = 'workbench';
    const sidebar = document.createElement('aside');
    sidebar.className = 'sidebar';
    const work = document.createElement('div');
    work.className = 'work' + (twoPanes ? ' two-panes' : '');
    element.append(sidebar, work);
    root.append(element);
    return { sidebar, work };
}

/** A view panel: a title strip with tools, a canvas host, and a status bar. */
export function viewPanel(work, title, className = '') {
    const element = document.createElement('section');
    element.className = `hud-panel view ${className}`;
    element.innerHTML = `
        <div class="view-title"><h2></h2><div class="tools"></div></div>
        <div class="canvas-host"><div class="overlay"></div><div class="busy">Building</div><div class="error" hidden></div></div>
        <div class="status"><div class="figures"></div><div class="exports"></div></div>`;
    element.querySelector('h2').textContent = title;
    work.append(element);
    const host = element.querySelector('.canvas-host');
    const busy = element.querySelector('.busy');
    const error = element.querySelector('.error');
    const figures = element.querySelector('.figures');
    figures.style.display = 'contents';
    return {
        element,
        host,
        tools: element.querySelector('.tools'),
        exports: element.querySelector('.exports'),
        overlay: element.querySelector('.overlay'),
        setBusy(on) { busy.classList.toggle('on', on); },
        /** Show a message (or hide it, with null). `action` adds a button to it: { label, run }, e.g. a reset. */
        setError(message, action = null) {
            error.hidden = !message;
            error.textContent = message ?? '';
            if (message && action) {
                const b = document.createElement('button');
                b.type = 'button';
                b.textContent = action.label;
                b.addEventListener('click', () => action.run());
                error.append(b);
            }
        },
        /** Show figures as [label, value] pairs */
        setFigures(list) {
            figures.innerHTML = '';
            for (const [label, value] of list) {
                const span = document.createElement('span');
                span.className = 'figure';
                span.append(`${label} `);
                const b = document.createElement('b');
                b.textContent = value;
                span.append(b);
                figures.append(span);
            }
        },
    };
}

/**
 * The 3D view panel, with its viewer and toolbar. `show(scene)` displays a scene. With `printLayout` (a function from
 * a scene's parts to { parts, beds }: the same parts placed on print beds), the toolbar gets "As printed", and
 * `shown()` is the scene as displayed: assembled, or laid out on the beds (what the 3MF export then follows).
 */
export function view3D(work, title = '3D preview', { printLayout = null } = {}) {
    const view = viewPanel(work, title, 'preview');
    const viewer = new Viewer(view.host);
    let last = null;
    let printed = false;
    const afterShow = new Set(); // callbacks that run after every show: the scene has been rebuilt and laid out
    const shown = () => (last && printed ? { ...last, ...printLayout(last.parts) } : last);
    const show = (scene, refit = false) => {
        last = scene;
        if (!scene) return;
        viewer.setScene(shown());
        if (refit) viewer.fit();
        for (const fn of [...afterShow]) fn();
    };
    const toggle = (text, initial, apply) => {
        const b = button(text, () => {
            const on = b.getAttribute('aria-pressed') !== 'true';
            b.setAttribute('aria-pressed', String(on));
            apply(on);
        });
        b.setAttribute('aria-pressed', String(initial));
        return b;
    };
    view.tools.append(
        button('Fit', () => viewer.fit('iso')),
        button('Top', () => viewer.fit('top')),
        button('Front', () => viewer.fit('front')),
        button('Side', () => viewer.fit('right')),
        toggle('Edges', true, (on) => viewer.setEdges(on)),
    );
    if (printLayout) {
        view.tools.append(toggle('As printed', false, (on) => {
            printed = on;
            show(last, true);
        }));
    }
    // Tooltips, by the buttons' labels (not their positions, which change when a tool is added or removed)
    const tips = { 'Fit': 'Frame the model', 'As printed': 'Lay every part flat on the print bed, as the 3MF is then exported' };
    for (const b of view.tools.children) if (tips[b.textContent]) b.title = tips[b.textContent];
    return { ...view, viewer, show, shown, afterShow: (fn) => { afterShow.add(fn); return () => afterShow.delete(fn); } };
}

/** Numbers for the status bar */
export const mm = (v) => `${(Math.round(v * 10) / 10).toLocaleString('en-US')} mm`;
export const size = (w, d, h) => `${round1(w)} × ${round1(d)} × ${round1(h)} mm`;
export const grams = (volume) => `${Math.round((volume / 1000) * 1.24)} g`; // a solid part in PLA (1.24 g/cm³)
const round1 = (v) => Math.round(v * 10) / 10;

/**
 * Settings panels in the sidebar: one Form per group, all editing the same values.
 * groups: [{ title, fields, collapsed }]. Returns { set(values), panels }.
 */

export function settings(sidebar, groups, values, onChange) {
    const forms = [];
    const panels = groups.map((group) => {
        const p = panel(group.title, { collapsed: group.collapsed });
        sidebar.append(p.element);
        const form = new Form(p.body, group.fields, values, (changed, key) => {
            Object.assign(values, changed);
            for (const other of forms) if (other !== form) other.set(values);
            onChange(values, key);
        });
        forms.push(form);
        return p;
    });
    return { panels, set(next) { Object.assign(values, next); forms.forEach((f) => f.set(values)); } };
}

/** Export buttons for a scene: STL (one file, or a zip of files for several parts) and 3MF (everything, placed). */

export function exportButtons(view, getScene, baseName, { perBed = false } = {}) {
    const stl = button('STL', () => {
        const scene = getScene();
        if (!scene) return;
        const name = baseName(scene);
        if (scene.parts.length === 1 && scene.parts[0].instances.length === 1) {
            const mesh = scene.parts[0].mesh;
            download(toSTL(mesh, [0, 0, -mesh.bounds.min[2]]), `${name}.stl`, 'model/stl');
        } else {
            download(toSTLZip(scene.parts), `${name} (STL).zip`, 'application/zip');
        }
    }, 'primary');
    stl.title = 'Download for any slicer (several parts: a zip of STL files)';
    let waiting = false; // the 3MF was asked for, and the printer settings are being given
    const downloadPlates = () => {
        const scene = getScene();
        if (!scene) return;
        const name = baseName(scene);
        if (scene.beds?.length > 1) {
            // Laid out on several beds: one 3MF with a plate for each. Elegoo Slicer, OrcaSlicer and Bambu Studio open it as laid out
            // here, but only if it carries the settings of the user's own slicer (without them the window calls it an old file and
            // loads the geometry only)
            if (!printerBed().projectSettings) {
                waiting = true;
                view.setError('A 3MF with several plates opens on its plates only with your slicer’s own settings in it. Give them once, in the printer settings (or use “3MF per bed”).', { label: 'Open printer settings', run: openPrinterDialog });
                return;
            }
            download(to3MFPlates(plateParts(scene), scene.beds.length, printerBed()), `${name} (${scene.beds.length} plates).3mf`, 'model/3mf');
        } else {
            download(to3MF(scene.parts), `${name}.3mf`, 'model/3mf');
        }
    };
    // Once the settings are given, the download that asked for them goes ahead, after the page has rebuilt for the new bed (the parts
    // may be split again, or laid out around the areas the printer keeps clear)
    let pending = false;
    const run = () => {
        if (!pending || !threemf.isConnected) return;
        pending = false;
        downloadPlates();
    };
    const stopWaiting = onPrinterChange((p, key) => {
        if (!threemf.isConnected) return stopWaiting();
        if (key === 'slicerProject' && waiting && p.slicerProject) {
            waiting = false;
            pending = true;
            view.setError(null);
            setTimeout(run, 4000); // in case nothing is rebuilt
        }
    });
    view.afterShow?.(run);
    const threemf = button('3MF', downloadPlates, 'primary');
    threemf.title = 'Download all the parts, named and placed, in one file. Laid out on several beds ("As printed"): one 3MF with a plate for each, for Elegoo Slicer, OrcaSlicer and Bambu Studio (give your slicer\u2019s settings in the printer settings first)';
    const extra = [];
    if (perBed) {
        const zip = button('3MF per bed', () => {
            const scene = getScene();
            if (!scene) return;
            const name = baseName(scene);
            const files = (scene.beds ? bedScenes(scene) : [{ parts: scene.parts }]).map((bed, i, all) => ({ name: `${name} (bed ${i + 1} of ${all.length}).3mf`, parts: bed.parts }));
            download(to3MFZip(files), `${name} (3MF, ${files.length} bed${files.length > 1 ? 's' : ''}).zip`, 'application/zip');
        });
        zip.title = 'A zip with a plain 3MF file for each print bed, for slicers that do not read plates (Cura, PrusaSlicer): open them one at a time';
        extra.push(zip);
    }
    view.exports.append(stl, threemf, ...extra);
    return { stl, threemf };
}
