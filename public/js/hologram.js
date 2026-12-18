import * as THREE from 'three';

/**
 * Renders one 3D scene from four cameras (front / right / back / left) and
 * composites the four views in the "+" layout used by a Pepper's-ghost
 * pyramid placed tip-down on the centre of the screen.
 *
 * Each pyramid face reflects the view beneath it, which flips it vertically,
 * so every view is drawn with the object's "up" pointing AWAY from the centre.
 */
export class HologramRenderer {
  constructor(canvas, scene, { cameraDistance = 5.5, fov = 35 } = {}) {
    this.scene = scene;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 1);

    // Pyramid layout settings (fractions of the screen's short side).
    this.settings = {
      size: 0.3, // size of each view
      gap: 0.12, // side of the empty centre square under the pyramid tip
      flip: true, // mirror for the reflection (turn off to view without a pyramid)
      guides: false,
      floor: true, // faint floor grid: a depth reference behind the floating image
    };

    // One camera per pyramid face. Bottom of the screen = front of the scene.
    // [cameraPosition, screenRotation] — the rotation places the view around the centre.
    const faces = [
      { dir: [0, 0, 1], rot: 0 }, // bottom of screen  -> front
      { dir: [1, 0, 0], rot: Math.PI / 2 }, // right of screen -> right
      { dir: [0, 0, -1], rot: Math.PI }, // top of screen     -> back
      { dir: [-1, 0, 0], rot: -Math.PI / 2 }, // left of screen -> left
    ];

    this.views = faces.map(({ dir, rot }) => {
      const cam = new THREE.PerspectiveCamera(fov, 1, 0.1, 100);
      cam.position.set(dir[0], dir[1], dir[2]).multiplyScalar(cameraDistance);
      cam.lookAt(0, 0, 0);
      const target = new THREE.WebGLRenderTarget(512, 512, { samples: 4 });
      const quad = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({ map: target.texture })
      );
      return { cam, target, quad, rot };
    });

    // Screen-space composite scene (units = CSS pixels, origin = screen centre).
    this.composite = new THREE.Scene();
    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
    for (const v of this.views) this.composite.add(v.quad);

    this.guides = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x335566 })
    );
    this.composite.add(this.guides);

    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    Object.assign(this.orthoCam, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
    this.orthoCam.updateProjectionMatrix();
    this.layout();
  }

  /** Recompute view positions from settings. Call after changing settings. */
  layout() {
    const short = Math.min(window.innerWidth, window.innerHeight);
    const s = short * this.settings.size;
    const gap = short * this.settings.gap;
    const offset = gap / 2 + s / 2;

    const px = Math.min(1024, Math.round(s * this.renderer.getPixelRatio()));
    for (const v of this.views) {
      v.target.setSize(px, px);
      v.quad.scale.set(s, this.settings.flip ? -s : s, 1);
      v.quad.rotation.z = v.rot;
      // Bottom view sits at (0, -offset); rotate that around the centre.
      v.quad.position.set(Math.sin(v.rot) * offset, -Math.cos(v.rot) * offset, 0);
    }

    // Guides: the pyramid's tip square plus its four edges running out at 45°.
    const g = gap / 2;
    const r = offset + s / 2;
    const pts = [];
    const corners = [[-g, -g], [g, -g], [g, g], [-g, g]];
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = corners[i];
      const [bx, by] = corners[(i + 1) % 4];
      pts.push(ax, ay, 0, bx, by, 0); // tip square
      pts.push(ax, ay, 0, Math.sign(ax) * r, Math.sign(ay) * r, 0); // edge
    }
    this.guides.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.guides.visible = this.settings.guides;
  }

  render() {
    const r = this.renderer;
    for (const v of this.views) {
      r.setRenderTarget(v.target);
      r.clear();
      this.onBeforeView?.(v.cam); // e.g. turn billboard text toward this view
      r.render(this.scene, v.cam);
    }
    r.setRenderTarget(null);
    r.clear();
    r.render(this.composite, this.orthoCam);
  }
}
