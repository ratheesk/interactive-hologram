import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { getGlowTexture } from './butterfly.js';

// Model: "Human Heart 3d Model" by Sourav Pan / Biology Notes Online, via NIH 3D
// (3DPX-022787), public domain (CC0). Downloaded by scripts/download-model.js.
const MODEL_URL = '/models/heart.glb';

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };

/**
 * Hologram look for the scanned heart: its own texture colours, brightened at
 * the silhouette (rim glow), with a light pulse on each beat.
 */
function hologramMaterial(map) {
  return new THREE.ShaderMaterial({
    ...additive,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: map },
      uHasMap: { value: map ? 1 : 0 },
      uTint: { value: new THREE.Color(0xff3a55) },
      uPulse: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform vec3 uTint;
      uniform float uPulse;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec3 base = uHasMap > 0.5 ? texture2D(uMap, vUv).rgb : uTint;
        float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.0);
        vec3 c = base * (0.55 + 0.6 * uPulse) + uTint * rim * (0.9 + 1.2 * uPulse) + vec3(1.0) * rim * 0.15;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}

/** Heartbeat shape: a strong "lub" then a softer "dub" in each cycle (0..1). */
function beatShape(phase) {
  const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
  return bump(phase, 0.12, 0.05) + 0.6 * bump(phase, 0.32, 0.05);
}

/**
 * A slowly rotating human heart that beats. Touched: it beats fast and hard
 * for a few seconds with a light pulse on each beat. Same interface as the
 * other creatures (object, hue, home, update, startle, hitZone).
 */
export class Heart {
  constructor({ hue = 350, scale = 1, home = new THREE.Vector3(), seed = Math.random() * 100 } = {}) {
    this.kind = 'heart';
    this.hue = hue;
    this.seed = seed;
    this.home = home.clone().add(new THREE.Vector3(0, -0.05, 0));
    this.size = scale;
    this.object = new THREE.Group();
    this.object.position.copy(this.home);
    this.object.scale.setScalar(scale);

    // Model holder: the GLB is ~1 unit tall; show it ~2.45 units tall.
    this.model = new THREE.Group();
    this.model.scale.setScalar(2.45);
    this.object.add(this.model);
    this.materials = [];
    new GLTFLoader().load(MODEL_URL, (gltf) => {
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        // Some exported models have no normals; the rim glow needs them.
        if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
        const mat = hologramMaterial(o.material?.map || null);
        o.material = mat;
        this.materials.push(mat);
      });
      // Centre the model on its bounding box.
      const box = new THREE.Box3().setFromObject(gltf.scene);
      gltf.scene.position.sub(box.getCenter(new THREE.Vector3()));
      this.model.add(gltf.scene);
    }, undefined, (err) => console.error('Heart model failed to load:', err));

    // Soft red glow behind the heart that flares on each beat.
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ ...additive, map: getGlowTexture(), color: 0xff2244, opacity: 0.25 }));
    this.glow.scale.setScalar(2.6);
    this.object.add(this.glow);

    this.time = seed;
    this.phase = 0;
    this.excite = 0; // 1 right after a touch, fades out
  }

  /** Touch zone (reaches up through the pyramid opening, where a fingertip stops). */
  hitZone() {
    const s = this.size;
    const p = this.object.position;
    return {
      a: p.clone().add(new THREE.Vector3(0, 2.0 * s, 0)),
      b: p.clone().add(new THREE.Vector3(0, -0.9 * s, 0)),
      r: 0.95 * s,
    };
  }

  hitCenter() {
    return this.object.position.clone();
  }

  /** Touched: race the heartbeat for a few seconds. */
  startle() {
    this.excite = 1;
    return true;
  }

  update(dt) {
    this.time += dt;
    this.excite = Math.max(0, this.excite - dt * 0.22); // ~4.5 s of racing
    const bpm = 64 + 76 * this.excite; // resting ~64 bpm, up to ~140 when touched
    this.phase = (this.phase + (dt * bpm) / 60) % 1;
    const beat = beatShape(this.phase);
    const strength = 0.05 + 0.07 * this.excite;

    this.model.scale.setScalar(2.45 * (1 + strength * beat));
    for (const m of this.materials) m.uniforms.uPulse.value = beat * (0.35 + 0.65 * this.excite);
    this.glow.material.opacity = 0.18 + 0.25 * beat * (0.5 + this.excite);

    this.object.rotation.y += dt * (0.4 * (this.autoSpin ?? 1) + 0.6 * this.excite); // autoSpin 0 = paused by a gesture
    this.object.position.copy(this.home);
    this.object.position.y += 0.03 * Math.sin(this.time * 0.9);
  }
}
