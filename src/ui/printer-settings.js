// The printer settings, one set for the whole app, and the ⚙ dialog that edits them.
//
// What they hold: the bed (for splitting, for "As printed" and for the 3MF's plates) and, if the user gave one, the
// settings of their own slicer, taken from a 3MF it saved (slicer-project.js). The 3MF with several plates needs those: without
// them Elegoo Slicer calls the file old and loads the geometry only (see HowTo.md). Pages listen for changes with
// onPrinterChange(); the dialog is in index.html, and mountPrinterDialog() wires it up.
import { Form, stored, store } from './form.js';
import { projectNotes, readSlicerProject, upgradeProject } from './slicer-project.js';

export const PRINTER_FIELDS = [
    { key: 'bedWidth', label: 'Print bed width', type: 'int', min: 100, max: 600, unit: 'mm', show: (v) => !v.slicerProject },
    { key: 'bedDepth', label: 'Print bed depth', type: 'int', min: 100, max: 600, unit: 'mm', show: (v) => !v.slicerProject, hint: 'For splitting a big part into pieces that fit, for "As printed", and for the 3MF: the parts are laid out on beds of this size. Set from your slicer, when you give its 3MF.' },
];
export const PRINTER_DEFAULTS = { bedWidth: 256, bedDepth: 256, slicerProject: null };

export const printer = stored('printer', PRINTER_DEFAULTS);

// A project kept by an older version lacks what newer ones read from it (the areas the printer keeps clear): bring it up to date
if (printer.slicerProject) {
    const upgraded = upgradeProject(printer.slicerProject);
    if (upgraded !== printer.slicerProject) {
        printer.slicerProject = upgraded;
        store('printer', printer);
    }
}

const listeners = new Set();

/** Run `fn(printer, key)` after every change of the settings. Returns the function that stops it (call it when the page unmounts). */
export function onPrinterChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function changed(key) {
    store('printer', printer);
    refresh();
    for (const fn of [...listeners]) fn(printer, key);
}

/** What the layout and the 3MF need to know of the printer: the bed, and the user's slicer settings, if given. */
export const printerBed = () => ({
    bedWidth: printer.bedWidth,
    bedDepth: printer.bedDepth,
    exclusions: printer.slicerProject?.exclusions ?? [], // where the printer keeps the bed clear
    projectSettings: printer.slicerProject?.config ?? null,
    sliceInfo: printer.slicerProject?.sliceInfo ?? null,
    application: printer.slicerProject?.application,
    orcaVersion: printer.slicerProject?.orcaVersion,
});

/** Keep a slicer project (from readSlicerProject): its settings, and its printer's bed. */
export function adoptProject(project) {
    printer.slicerProject = project;
    printer.bedWidth = Math.round(project.bedWidth);
    printer.bedDepth = Math.round(project.bedDepth);
    changed('slicerProject');
}

/** Forget the slicer project: the bed stays as it was. */
export function removeProject() {
    printer.slicerProject = null;
    changed('slicerProject');
}

// ---- The dialog ----

let dialog = null;
let parts = null;

export function openPrinterDialog() {
    dialog?.showModal();
}

const el = (tag, className, html) => Object.assign(document.createElement(tag), { className, ...(html !== undefined ? { innerHTML: html } : {}) });

const escapeHtml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);

/** Wire up the ⚙ button and the dialog of index.html. */
export function mountPrinterDialog() {
    dialog = document.getElementById('printer-dialog');
    const gear = document.getElementById('printer');
    const body = dialog.querySelector('.printer-body');

    const drop = el('div', 'dropzone', '<b>Drop a 3MF your slicer saved</b> here, or click to choose one');
    drop.tabIndex = 0;
    drop.setAttribute('role', 'button');
    const set = el('div', 'printer-set');
    const name = el('div', 'printer-name');
    const detail = el('div', 'printer-detail');
    const buttons = el('div', 'printer-buttons');
    const replace = Object.assign(el('button', ''), { type: 'button', textContent: 'Replace' });
    const remove = Object.assign(el('button', 'danger'), { type: 'button', textContent: 'Remove' });
    buttons.append(replace, remove);
    set.append(name, detail, buttons);
    const message = el('p', 'printer-message');
    message.setAttribute('role', 'status');
    message.hidden = true;
    const warning = el('p', 'printer-warning');
    warning.setAttribute('role', 'alert');
    warning.hidden = true;
    const hint = el('p', 'printer-hint', 'A project your slicer saved (File, Save project): once is enough. Its printer and filament settings go into the 3MF files with several plates, so the slicer opens the plates as laid out here instead of arranging the parts again, and the bed size is taken from it.');
    const pick = Object.assign(el('input'), { type: 'file', accept: '.3mf' });
    pick.hidden = true;
    const formHost = el('div', 'printer-form');
    body.append(drop, set, warning, pick, message, hint, formHost);

    const form = new Form(formHost, PRINTER_FIELDS, printer, (values, key) => {
        Object.assign(printer, values);
        changed(key);
    });

    const say = (text, bad = false) => {
        message.textContent = text ?? '';
        message.hidden = !text;
        message.classList.toggle('bad', bad);
    };
    async function take(file) {
        if (!file) return;
        say('Reading…');
        try {
            adoptProject(readSlicerProject(await file.arrayBuffer(), file.name));
            say(null);
        } catch (error) {
            say(error.message, true);
        }
    }

    drop.addEventListener('click', () => pick.click());
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick.click(); } });
    replace.addEventListener('click', () => pick.click());
    remove.addEventListener('click', () => { say(null); removeProject(); });
    pick.addEventListener('change', () => { take(pick.files[0]); pick.value = ''; });
    // A file dropped anywhere on the dialog is taken
    dialog.addEventListener('dragover', (e) => { e.preventDefault(); dialog.classList.add('over'); });
    dialog.addEventListener('dragleave', (e) => { if (e.target === dialog) dialog.classList.remove('over'); });
    dialog.addEventListener('drop', (e) => {
        e.preventDefault();
        dialog.classList.remove('over');
        take(e.dataTransfer.files[0]);
    });
    dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
    gear.addEventListener('click', () => dialog.showModal());

    parts = { gear, drop, set, name, detail, warning, form };
    refresh();
}

/** Show the state: the printer it is set for, or the drop zone; the gear's mark and title. */
function refresh() {
    if (!parts) return;
    const project = printer.slicerProject;
    const { gear, drop, set, name, detail, warning, form } = parts;
    drop.hidden = Boolean(project);
    set.hidden = !project;
    if (project) {
        name.textContent = project.label;
        const { profile, modified } = projectNotes(project.config);
        detail.innerHTML = `${escapeHtml(project.application ?? 'Your slicer')} · from ${escapeHtml(project.name)}${profile ? `<br>Profiles: ${escapeHtml(profile)}` : ''}`;
        // Settings changed from the profile (a calibration file does that) go into every 3MF: say so
        warning.innerHTML = modified.length ? `<b>This project changes the profile's settings:</b> ${escapeHtml(modified.join(', '))}. They go into every 3MF made here. If they were for a calibration, drop a project saved with your usual settings instead.` : '';
        warning.hidden = !modified.length;
    } else {
        warning.hidden = true;
    }
    gear.classList.toggle('set', Boolean(project));
    gear.title = project ? `Printer settings: ${project.label}` : 'Printer settings: not set yet';
    form.set(printer);
}
