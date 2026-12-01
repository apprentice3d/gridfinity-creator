// A settings form built from a description of its fields, so each page only says *what* it needs:
//
//   { key: 'cellsX', label: 'Width', type: 'int', min: 1, max: 10, unit: 'cells' }
//   { key: 'stackingLip', label: 'Stacking lip', type: 'bool' }
//   { key: 'bottomHoles', label: 'Bottom holes', type: 'choice', options: [['none', 'None'], ['magnet', 'Magnets']] }
//   { ..., show: (values) => values.sizeMode === 'drawer' }   // only shown when it applies
//   { ..., hint: 'A line of help under the field' }
//
// Numbers get a slider and a box to type in. The form calls onChange(values) on every change.

export class Form {
    constructor(container, fields, values, onChange) {
        this.container = container;
        this.fields = fields;
        this.values = { ...values };
        this.onChange = onChange;
        this.rows = new Map();
        container.classList.add('form');
        for (const field of fields) {
            const row = this.makeRow(field);
            this.rows.set(field.key, row);
            container.append(row.element);
        }
        this.refresh();
    }

    /** Replace the values (e.g. after a reset, or when another bin is selected). Doesn't call onChange. */
    set(values) {
        this.values = { ...values };
        this.refresh();
    }

    change(key, value) {
        this.values[key] = value;
        this.refresh();
        this.onChange({ ...this.values }, key);
    }

    refresh() {
        for (const field of this.fields) {
            const row = this.rows.get(field.key);
            row.element.hidden = field.show ? !field.show(this.values) : false;
            row.update(this.values[field.key]);
        }
    }

    makeRow(field) {
        const element = document.createElement('div');
        element.className = 'field';
        const id = `field-${field.key}-${Math.random().toString(36).slice(2, 7)}`;
        const label = document.createElement('label');
        label.textContent = field.label;
        label.htmlFor = id;
        element.append(label);
        let update;

        if (field.type === 'bool') {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'switch';
            button.id = id;
            button.setAttribute('role', 'switch');
            button.addEventListener('click', () => this.change(field.key, !this.values[field.key]));
            element.append(button);
            update = (v) => button.setAttribute('aria-checked', String(Boolean(v)));
        } else if (field.type === 'choice') {
            const group = document.createElement('div');
            group.className = 'segmented';
            group.setAttribute('role', 'group');
            const buttons = field.options.map(([value, text]) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.textContent = text;
                b.addEventListener('click', () => this.change(field.key, value));
                group.append(b);
                return [value, b];
            });
            element.append(group);
            update = (v) => buttons.forEach(([value, b]) => b.setAttribute('aria-pressed', String(value === v)));
        } else {
            // 'int' or 'number': a box to type in, and a slider under it
            const step = field.step ?? (field.type === 'int' ? 1 : 0.1);
            const value = document.createElement('div');
            value.className = 'value';
            const input = document.createElement('input');
            Object.assign(input, { type: 'number', id, min: field.min, max: field.max, step });
            value.append(input);
            if (field.unit) {
                const unit = document.createElement('span');
                unit.className = 'unit';
                unit.textContent = field.unit;
                value.append(unit);
            }
            const slider = document.createElement('input');
            Object.assign(slider, { type: 'range', min: field.min, max: field.sliderMax ?? field.max, step });
            slider.tabIndex = -1;
            slider.setAttribute('aria-hidden', 'true');
            element.append(value, slider);

            const clamp = (v) => {
                let n = Number(v);
                if (!Number.isFinite(n)) return this.values[field.key];
                if (field.type === 'int') n = Math.round(n);
                return Math.min(field.max, Math.max(field.min, n));
            };
            slider.addEventListener('input', () => this.change(field.key, clamp(slider.value)));
            input.addEventListener('change', () => this.change(field.key, clamp(input.value)));
            update = (v) => {
                if (document.activeElement !== input) input.value = v;
                slider.value = v;
            };
        }

        if (field.hint) {
            const hint = document.createElement('div');
            hint.className = 'hint';
            hint.textContent = field.hint;
            element.append(hint);
        }
        return { element, update };
    }
}

/** A collapsible panel for the sidebar. Returns { element, body, note }. */
export function panel(title, { collapsed = false, id } = {}) {
    const element = document.createElement('section');
    element.className = 'hud-panel collapsible' + (collapsed ? ' collapsed' : '');
    if (id) element.id = id;
    const head = document.createElement('div');
    head.className = 'panel-title';
    head.innerHTML = '<h2></h2><span class="panel-note"></span><span class="chevron"></span>';
    head.querySelector('h2').textContent = title;
    head.addEventListener('click', () => element.classList.toggle('collapsed'));
    const body = document.createElement('div');
    body.className = 'panel-body';
    element.append(head, body);
    return { element, body, note: head.querySelector('.panel-note'), title: head.querySelector('h2') };
}

/** A button. */
export function button(text, onClick, className = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    if (className) b.className = className;
    b.addEventListener('click', onClick);
    return b;
}

/** Keep a page's settings in the browser between visits. */
export function stored(name, defaults) {
    try {
        const saved = JSON.parse(localStorage.getItem(`gridfinity-creator:${name}`));
        return saved ? { ...structuredClone(defaults), ...saved } : structuredClone(defaults);
    } catch {
        return structuredClone(defaults);
    }
}

export function store(name, values) {
    localStorage.setItem(`gridfinity-creator:${name}`, JSON.stringify(values));
}
