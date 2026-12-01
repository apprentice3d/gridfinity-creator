// The app shell: a tiny hash router (#/editor, #/baseplate, #/bin, #/cutout) and the help dialog.
// Each page is a module with { title, subtitle, mount(root) }, and mount() returns a function that unmounts it.
import { mountPrinterDialog } from './ui/printer-settings.js';
import './css/main.css';
import * as editor from './pages/editor.js';
import * as baseplate from './pages/baseplate.js';
import * as bin from './pages/bin.js';
import * as cutout from './pages/cutout.js';

const pages = { editor, baseplate, bin, cutout };
const root = document.getElementById('page');
let unmount = null;

function route() {
    const name = location.hash.replace(/^#\/?/, '') || 'editor';
    const page = pages[name] ?? editor;
    unmount?.();
    for (const tab of document.querySelectorAll('#nav [data-page]')) {
        tab.setAttribute('aria-selected', String(tab.dataset.page === name));
    }
    document.getElementById('page-sub').textContent = page.subtitle;
    document.title = `${page.title} | Gridfinity Creator`;
    unmount = page.mount(root);
}

mountPrinterDialog();
window.addEventListener('hashchange', route);
route();

const help = document.getElementById('help-dialog');
document.getElementById('help').addEventListener('click', () => help.showModal());
help.querySelector('.help-close').addEventListener('click', () => help.close());
