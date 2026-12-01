// A 2D top view on a canvas, in millimetres, with y towards the back (up on screen) like the 3D view seen from above.
// It handles the canvas size, the pixel ratio and the mm <-> pixel conversion; the page draws on it and handles the
// pointer, always in mm.

export class Plan2D {
    /**
     * draw(ctx, plan): paint the view (called on every redraw)
     * pointer: { down(p, event), move(p, event), up(p, event) }, where p = [x, y] in mm
     */
    constructor(host, { draw, pointer = {} }) {
        this.host = host;
        this.draw = draw;
        this.canvas = document.createElement('canvas');
        host.append(this.canvas);
        this.ctx = this.canvas.getContext('2d');
        this.bounds = { minX: -50, minY: -50, maxX: 50, maxY: 50 };
        this.margin = 28; // px around the bounds

        new ResizeObserver(() => this.resize()).observe(host);
        this.resize();

        const at = (e) => {
            const rect = this.canvas.getBoundingClientRect();
            return this.toWorld(e.clientX - rect.left, e.clientY - rect.top);
        };
        this.canvas.addEventListener('pointerdown', (e) => {
            this.canvas.setPointerCapture(e.pointerId);
            pointer.down?.(at(e), e);
        });
        this.canvas.addEventListener('pointermove', (e) => pointer.move?.(at(e), e));
        this.canvas.addEventListener('pointerup', (e) => pointer.up?.(at(e), e));
        this.canvas.addEventListener('pointercancel', (e) => pointer.up?.(at(e), e));
    }

    resize() {
        const ratio = window.devicePixelRatio || 1;
        this.width = this.host.clientWidth;
        this.height = this.host.clientHeight;
        if (!this.width || !this.height) return;
        this.canvas.width = Math.round(this.width * ratio);
        this.canvas.height = Math.round(this.height * ratio);
        this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        this.fitBounds();
        this.redraw();
    }

    /** The area (in mm) that must be visible: the view zooms to fit it. */
    setBounds(bounds) {
        this.bounds = bounds;
        this.fitBounds();
        this.redraw();
    }

    fitBounds() {
        const { minX, minY, maxX, maxY } = this.bounds;
        const w = Math.max(1, this.width - 2 * this.margin);
        const h = Math.max(1, this.height - 2 * this.margin);
        this.scale = Math.min(w / (maxX - minX), h / (maxY - minY)); // px per mm
        this.centre = [(minX + maxX) / 2, (minY + maxY) / 2];
    }

    toScreen([x, y]) {
        return [this.width / 2 + (x - this.centre[0]) * this.scale, this.height / 2 - (y - this.centre[1]) * this.scale];
    }

    toWorld(px, py) {
        return [this.centre[0] + (px - this.width / 2) / this.scale, this.centre[1] - (py - this.height / 2) / this.scale];
    }

    redraw() {
        if (!this.width) return;
        this.ctx.clearRect(0, 0, this.width, this.height);
        this.draw(this.ctx, this);
    }

    // Drawing helpers, in mm

    path(points, close = true) {
        const ctx = this.ctx;
        points.forEach((p, i) => {
            const [x, y] = this.toScreen(p);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        if (close) ctx.closePath();
    }

    roundRect(x0, y0, x1, y1, radius) {
        const [sx0, sy0] = this.toScreen([x0, y1]);
        const [sx1, sy1] = this.toScreen([x1, y0]);
        this.ctx.roundRect(sx0, sy0, sx1 - sx0, sy1 - sy0, Math.max(0, radius * this.scale));
    }

    text(content, [x, y], { size = 11, color = '#2a2e35', align = 'center', weight = 700 } = {}) {
        const ctx = this.ctx;
        const [sx, sy] = this.toScreen([x, y]);
        ctx.font = `${weight} ${size}px "Avenir Next", "Segoe UI", system-ui, sans-serif`;
        ctx.fillStyle = color;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillText(content, sx, sy);
    }
}

/** True when the point is inside the contours (even-odd rule, like the geometry). */
export function insideContours([x, y], contours) {
    let inside = false;
    for (const c of contours) {
        for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
            const [xi, yi] = c[i];
            const [xj, yj] = c[j];
            if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
    }
    return inside;
}
