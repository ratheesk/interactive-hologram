import * as THREE from 'three';

/** Text billboard (sprite) drawn on a canvas; long text wraps onto two lines. */
export function textSprite(text, { size = 100, color = '#e8fbff', glow = '#00d0ff', w = 1024, h = 128, lines = 1, depthTest = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h * lines;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest, opacity: 0 }));
  s.renderOrder = 5;
  s.setText = (str) => {
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    let rows = [str];
    if (lines > 1 && str.length > 18) {
      const mid = str.length / 2;
      let cut = -1;
      for (let i = 0; i < str.length; i++) if (str[i] === ' ' && (cut < 0 || Math.abs(i - mid) < Math.abs(cut - mid))) cut = i;
      if (cut > 0) rows = [str.slice(0, cut), str.slice(cut + 1)];
    }
    let px = size;
    const widest = () => Math.max(...rows.map((r) => ctx.measureText(r).width));
    do {
      ctx.font = `bold ${px}px system-ui, sans-serif`;
      px -= 2;
    } while (widest() > w * 0.94 && px > 16);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = glow;
    ctx.shadowBlur = 16;
    ctx.fillStyle = color;
    const y0 = c.height / 2 - ((rows.length - 1) * h) / 2;
    rows.forEach((r, i) => ctx.fillText(r, w / 2, y0 + i * h));
    t.needsUpdate = true;
  };
  s.setText(text);
  return s;
}
