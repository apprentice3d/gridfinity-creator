// Binary STL: an 80-byte header, the triangle count, then 50 bytes per triangle (a normal, 3 vertices, 2 spare bytes).
// It's the simplest format every slicer reads. `offset` moves the mesh (e.g. to put a part on z = 0).

export function toSTL(mesh, offset = [0, 0, 0]) {
    const { positions, indices } = mesh;
    const count = indices.length / 3;
    const buffer = new ArrayBuffer(84 + count * 50);
    const view = new DataView(buffer);
    const header = 'Gridfinity Creator';
    for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i));
    view.setUint32(80, count, true);

    let o = 84;
    const v = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let t = 0; t < count; t++) {
        for (let k = 0; k < 3; k++) {
            const i = indices[t * 3 + k] * 3;
            v[k][0] = positions[i] + offset[0];
            v[k][1] = positions[i + 1] + offset[1];
            v[k][2] = positions[i + 2] + offset[2];
        }
        const n = normal(v[0], v[1], v[2]);
        for (const value of [...n, ...v[0], ...v[1], ...v[2]]) {
            view.setFloat32(o, value, true);
            o += 4;
        }
        o += 2; // attribute byte count, unused
    }
    return new Uint8Array(buffer);
}

function normal(a, b, c) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const length = Math.hypot(x, y, z) || 1;
    return [x / length, y / length, z / length];
}
