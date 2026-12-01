// The page's side of the geometry worker. One worker for the whole app, and "latest wins": while a scene is being
// built, newer requests replace each other, and only the last one is built next. Dragging a slider from 1 to 10 then
// builds 2 or 3 scenes, not 10.

const worker = new Worker(new URL('./geometry.worker.js', import.meta.url), { type: 'module' });
const waiting = new Map(); // id -> { resolve, reject }
let nextId = 1;
let busy = false;
let pending = null; // the newest request that couldn't be sent yet

worker.onmessage = ({ data }) => {
    const handlers = waiting.get(data.id);
    waiting.delete(data.id);
    busy = false;
    if (data.error) handlers.reject(new Error(data.error));
    else handlers.resolve(data.scene);
    sendNext();
};

/** Build a scene. Resolves with the scene, or with null if a newer request made this one obsolete. */
export function generate(kind, params) {
    if (pending) pending.resolve(null);
    return new Promise((resolve, reject) => {
        pending = { kind, params, resolve, reject };
        sendNext();
    });
}

function sendNext() {
    if (busy || !pending) return;
    const { kind, params, resolve, reject } = pending;
    pending = null;
    busy = true;
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, kind, params });
}
