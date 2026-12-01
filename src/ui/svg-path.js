// SVG path data, read without the DOM: the same reader as in Table Organizer Creator.

/**
 * A path's data as rings of points, one per subpath, every curve and arc cut into straight pieces no longer than
 * about `tolerance` from it. All the commands, absolute and relative: M L H V C S Q T A Z. Plain JS, no DOM.
 */
export function flattenPath(d, tolerance = 0.1) {
    let i = 0;
    const skip = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
    const number = () => {
        skip();
        const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(d.slice(i, i + 40));
        if (!m) throw new Error('Unreadable path data in that SVG');
        i += m[0].length;
        return Number(m[0]);
    };
    const flag = () => { skip(); const c = d[i++]; if (c !== '0' && c !== '1') throw new Error('Unreadable arc in that SVG'); return c === '1'; };
    const more = () => { skip(); return i < d.length && /[-+.\d]/.test(d[i]); };

    const rings = [];
    let ring = null;
    let x = 0, y = 0, sx = 0, sy = 0; // the pen, the subpath's start
    let cx = 0, cy = 0, last = ''; // the last control point, for S and T
    const to = (nx, ny) => { ring.push([nx, ny]); x = nx; y = ny; };
    const pieces = (...pts) => {
        let length = 0;
        for (let k = 1; k < pts.length; k++) length += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
        return Math.min(64, Math.max(2, Math.ceil(Math.sqrt(length / tolerance) * 1.5)));
    };
    const cubic = (x1, y1, x2, y2, ex, ey) => {
        const x0 = x, y0 = y, n = pieces([x0, y0], [x1, y1], [x2, y2], [ex, ey]);
        for (let k = 1; k <= n; k++) {
            const t = k / n, u = 1 - t;
            to(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey);
        }
        cx = x2; cy = y2;
    };
    const quad = (x1, y1, ex, ey) => {
        const x0 = x, y0 = y, n = pieces([x0, y0], [x1, y1], [ex, ey]);
        for (let k = 1; k <= n; k++) {
            const t = k / n, u = 1 - t;
            to(u * u * x0 + 2 * u * t * x1 + t * t * ex, u * u * y0 + 2 * u * t * y1 + t * t * ey);
        }
        cx = x1; cy = y1;
    };
    const arc = (rx, ry, angle, large, sweep, ex, ey) => {
        // The SVG spec's endpoint-to-centre conversion (appendix B.2.4)
        rx = Math.abs(rx); ry = Math.abs(ry);
        if (!rx || !ry || (ex === x && ey === y)) return to(ex, ey);
        const phi = (angle * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
        const dx = (x - ex) / 2, dy = (y - ey) / 2;
        const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
        const grow = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
        if (grow > 1) { rx *= Math.sqrt(grow); ry *= Math.sqrt(grow); }
        const num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
        const f = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
        const ccx = (f * rx * y1) / ry, ccy = (-f * ry * x1) / rx;
        const mx = cos * ccx - sin * ccy + (x + ex) / 2, my = sin * ccx + cos * ccy + (y + ey) / 2;
        const a0 = Math.atan2((y1 - ccy) / ry, (x1 - ccx) / rx);
        let da = Math.atan2((-y1 - ccy) / ry, (-x1 - ccx) / rx) - a0;
        if (sweep && da < 0) da += 2 * Math.PI;
        if (!sweep && da > 0) da -= 2 * Math.PI;
        const n = Math.min(64, Math.max(2, Math.ceil((Math.abs(da) * Math.sqrt(Math.max(rx, ry) / tolerance)) / 2)));
        for (let k = 1; k <= n; k++) {
            const a = a0 + (da * k) / n, px = rx * Math.cos(a), py = ry * Math.sin(a);
            to(k === n ? ex : mx + cos * px - sin * py, k === n ? ey : my + sin * px + cos * py);
        }
    };

    let command = '';
    skip();
    while (i < d.length) {
        if (/[a-zA-Z]/.test(d[i])) command = d[i++];
        else if (!command) throw new Error('Unreadable path data in that SVG');
        const rel = command === command.toLowerCase();
        const C = command.toUpperCase();
        const ox = rel ? x : 0, oy = rel ? y : 0;
        if (C === 'Z') {
            if (ring) { x = sx; y = sy; }
            ring = null;
            last = 'Z';
            skip();
            continue;
        }
        if (C === 'M') {
            const nx = number() + ox, ny = number() + oy;
            ring = [];
            rings.push(ring);
            to(nx, ny);
            sx = nx; sy = ny;
            command = rel ? 'l' : 'L'; // more pairs after a move are lines
        } else {
            if (!ring) { ring = [[x, y]]; rings.push(ring); sx = x; sy = y; } // drawing on after a Z
            if (C === 'L') to(number() + ox, number() + oy);
            else if (C === 'H') to(number() + ox, y);
            else if (C === 'V') to(x, number() + oy);
            else if (C === 'C') cubic(number() + ox, number() + oy, number() + ox, number() + oy, number() + ox, number() + oy);
            else if (C === 'S') {
                const [rx1, ry1] = last === 'C' || last === 'S' ? [2 * x - cx, 2 * y - cy] : [x, y];
                cubic(rx1, ry1, number() + ox, number() + oy, number() + ox, number() + oy);
            } else if (C === 'Q') quad(number() + ox, number() + oy, number() + ox, number() + oy);
            else if (C === 'T') {
                const [qx, qy] = last === 'Q' || last === 'T' ? [2 * x - cx, 2 * y - cy] : [x, y];
                quad(qx, qy, number() + ox, number() + oy);
            } else if (C === 'A') {
                const rx = number(), ry = number(), angle = number(), large = flag(), sweep = flag();
                arc(rx, ry, angle, large, sweep, number() + ox, number() + oy);
            } else throw new Error(`Unknown path command "${command}" in that SVG`);
        }
        last = C;
        if (!more()) skip();
    }
    // A ring that comes back to its start: drop the repeated point
    for (const r of rings) {
        const a = r[0], b = r[r.length - 1];
        if (r.length > 1 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) r.pop();
    }
    return rings;
}
