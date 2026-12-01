// The 3D view: three.js, with Z up like the generators (and like slicers), an orbit camera, a 42 mm floor grid,
// and crisp edges.
//
// It renders on demand (when something changes, or while the camera glides), not 60 times a second: a CAD view is
// still most of the time, and the laptop's fan should be too.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

const COLORS = {
    bin: 0x5f8fcf,
    cutout: 0x5f8fcf,
    baseplate: 0xb9bec6,
    selected: 0xf0a23b,
};
// Bins of a layout get one of these, by their shape, so identical bins look alike
export const BIN_PALETTE = [0x5f8fcf, 0x6fb08a, 0xd0925a, 0x9b7fc8, 0xc7c160, 0x5fb7c0, 0xc97a8f, 0x8a97a8];

export class Viewer {
    constructor(host) {
        this.host = host;
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        host.append(this.renderer.domElement);

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(35, 1, 1, 20000);
        this.camera.up.set(0, 0, 1);
        this.camera.position.set(160, -220, 180);

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.12;
        this.controls.addEventListener('change', () => this.render());

        this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f98, 1.6));
        const sun = new THREE.DirectionalLight(0xffffff, 1.6);
        sun.position.set(0.6, -0.9, 1.4);
        this.scene.add(sun);
        const fill = new THREE.DirectionalLight(0xffffff, 0.5);
        fill.position.set(-1, 0.8, 0.4);
        this.scene.add(fill);

        this.model = new THREE.Group();
        this.scene.add(this.model);
        this.floor = new THREE.Group();
        this.scene.add(this.floor);

        this.edges = true;
        this.selectedId = null;
        this.fitted = false;

        new ResizeObserver(() => this.resize()).observe(host);
        this.resize();
        this.enablePicking();
    }

    resize() {
        const { clientWidth: w, clientHeight: h } = this.host;
        if (!w || !h) return;
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.render();
    }

    render() {
        if (this.frame) return;
        this.frame = requestAnimationFrame(() => {
            this.frame = null;
            const moving = this.controls.update(); // true while the camera still glides (damping)
            this.renderer.render(this.scene, this.camera);
            if (moving) this.render();
        });
    }

    /** Show a scene: { parts: [{ key, role, mesh, instances, ids }] }. Geometry is reused between calls by key. */
    setScene(scene) {
        this.geometries ??= new Map();
        this.beds = scene.beds ?? null; // print beds ({ x, y, width, depth, oversize }), drawn as outlines on the floor
        const used = new Set();
        for (const child of [...this.model.children]) {
            this.model.remove(child);
            child.traverse((o) => o.material?.dispose());
        }

        let colorIndex = 0;
        for (const part of scene.parts) {
            used.add(part.key);
            let entry = this.geometries.get(part.key);
            if (!entry) {
                entry = makeGeometry(part.mesh);
                this.geometries.set(part.key, entry);
            }
            const color = part.role === 'bin' && scene.parts.length > 1
                ? BIN_PALETTE[colorIndex++ % BIN_PALETTE.length]
                : COLORS[part.role] ?? COLORS.bin;
            part.instances.forEach((position, i) => {
                const group = new THREE.Group();
                group.position.set(...position);
                group.userData = { id: part.ids?.[i] ?? null, color };
                const material = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.05, side: THREE.FrontSide });
                group.add(new THREE.Mesh(entry.surface, material));
                const lines = new THREE.LineSegments(entry.edges, new THREE.LineBasicMaterial({ color: 0x2a2e35, transparent: true, opacity: 0.35 }));
                lines.userData.edges = true;
                group.add(lines);
                this.model.add(group);
            });
        }
        // Free the geometry of parts that are gone
        for (const [key, entry] of this.geometries) {
            if (!used.has(key)) {
                entry.surface.dispose();
                entry.edges.dispose();
                this.geometries.delete(key);
            }
        }

        this.applyDisplay();
        this.updateFloor();
        if (!this.fitted) {
            this.fit();
            this.fitted = true;
        }
        this.render();
    }

    applyDisplay() {
        this.model.traverse((o) => {
            if (!o.material) return;
            if (o.userData.edges) o.visible = this.edges;
            if (o.isMesh) {
                const id = o.parent.userData.id;
                o.material.color.setHex(id !== null && id === this.selectedId ? COLORS.selected : o.parent.userData.color);
            }
        });
        this.render();
    }

    setEdges(on) { this.edges = on; this.applyDisplay(); }
    select(id) { this.selectedId = id; this.applyDisplay(); }

    bounds() {
        const box = new THREE.Box3().setFromObject(this.model);
        for (const bed of this.beds ?? []) {
            box.expandByPoint(new THREE.Vector3(bed.x, bed.y, 0));
            box.expandByPoint(new THREE.Vector3(bed.x + bed.width, bed.y + bed.depth, 0));
        }
        if (box.isEmpty()) box.set(new THREE.Vector3(-42, -42, 0), new THREE.Vector3(42, 42, 20));
        return box;
    }

    /** Frame the model, from a direction: 'iso' (default), 'top', 'front' or 'right'. */
    fit(direction = 'iso') {
        const box = this.bounds();
        const centre = box.getCenter(new THREE.Vector3());
        const radius = box.getSize(new THREE.Vector3()).length() / 2;
        // The narrower of the two angles of view: the vertical one, or the horizontal one in a tall, narrow view
        const vertical = THREE.MathUtils.degToRad(this.camera.fov);
        const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * this.camera.aspect);
        // A little closer than the bounding sphere, except for print beds, whose corners would be cut off
        const distance = (radius / Math.sin(Math.min(vertical, horizontal) / 2)) * (this.beds?.length ? 1 : 0.92);
        const dirs = {
            iso: new THREE.Vector3(0.55, -0.95, 0.75),
            top: new THREE.Vector3(0, -0.001, 1),
            front: new THREE.Vector3(0, -1, 0.12),
            right: new THREE.Vector3(1, 0, 0.12),
        };
        const dir = (dirs[direction] ?? dirs.iso).clone().normalize();
        this.camera.position.copy(centre).addScaledVector(dir, distance);
        this.camera.near = distance / 100;
        this.camera.far = distance * 20;
        this.camera.updateProjectionMatrix();
        this.controls.target.copy(centre);
        this.controls.update();
        this.render();
    }

    // A floor grid of 42 mm cells, a bit bigger than the model
    updateFloor() {
        for (const child of [...this.floor.children]) {
            this.floor.remove(child);
            child.geometry.dispose();
            child.material.dispose();
        }
        const box = this.bounds();
        const pitch = 42;
        const margin = pitch * 2;
        const x0 = Math.floor((box.min.x - margin) / pitch) * pitch;
        const x1 = Math.ceil((box.max.x + margin) / pitch) * pitch;
        const y0 = Math.floor((box.min.y - margin) / pitch) * pitch;
        const y1 = Math.ceil((box.max.y + margin) / pitch) * pitch;
        const points = [];
        for (let x = x0; x <= x1; x += pitch) points.push(x, y0, 0, x, y1, 0);
        for (let y = y0; y <= y1; y += pitch) points.push(x0, y, 0, x1, y, 0);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
        const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x868c95, transparent: true, opacity: 0.35 }));
        lines.position.z = -0.05;
        this.floor.add(lines);

        // The print beds: a light sheet with a dark outline each (red: a part too big for the bed)
        for (const bed of this.beds ?? []) {
            const color = bed.oversize ? 0xd04a3a : 0x2b5fae;
            const sheet = new THREE.Mesh(
                new THREE.PlaneGeometry(bed.width, bed.depth),
                new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.07, depthWrite: false }),
            );
            sheet.position.set(bed.x + bed.width / 2, bed.y + bed.depth / 2, -0.03);
            this.floor.add(sheet);
            // The areas the printer keeps clear (purge and wiper corners): parts are laid out around them
            for (const [ex0, ey0, ex1, ey1] of bed.exclusions ?? []) {
                const area = new THREE.Mesh(
                    new THREE.PlaneGeometry(ex1 - ex0, ey1 - ey0),
                    new THREE.MeshBasicMaterial({ color: 0xd04a3a, transparent: true, opacity: 0.22, depthWrite: false }),
                );
                area.position.set(bed.x + (ex0 + ex1) / 2, bed.y + (ey0 + ey1) / 2, -0.01);
                this.floor.add(area);
            }
            const { x, y, width: w, depth: d } = bed;
            const outline = new THREE.BufferGeometry();
            outline.setAttribute('position', new THREE.Float32BufferAttribute([x, y, 0, x + w, y, 0, x + w, y, 0, x + w, y + d, 0, x + w, y + d, 0, x, y + d, 0, x, y + d, 0, x, y, 0], 3));
            const edge = new THREE.LineSegments(outline, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
            edge.position.z = -0.02;
            this.floor.add(edge);
        }
    }

    // Click (without dragging) on a part: report its id, e.g. to select a bin of the layout
    enablePicking() {
        const canvas = this.renderer.domElement;
        let down = null;
        canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
        canvas.addEventListener('pointerup', (e) => {
            if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || !this.onPick) return;
            const rect = canvas.getBoundingClientRect();
            const pointer = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
            const ray = new THREE.Raycaster();
            ray.setFromCamera(pointer, this.camera);
            const targets = this.model.children.map((g) => g.children[0]);
            const hit = ray.intersectObjects(targets, false)[0];
            this.onPick(hit ? hit.object.parent.userData.id : null);
        });
    }
}

// The mesh as three.js geometry: smooth normals on curved faces but sharp ones on edges sharper than 30°, and
// the edge lines (for the CAD look) where faces meet at more than 25°.
function makeGeometry(mesh) {
    const indexed = new THREE.BufferGeometry();
    indexed.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    indexed.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    const surface = toCreasedNormals(indexed, THREE.MathUtils.degToRad(30));
    const edges = new THREE.EdgesGeometry(indexed, 25);
    indexed.dispose();
    return { surface, edges };
}
