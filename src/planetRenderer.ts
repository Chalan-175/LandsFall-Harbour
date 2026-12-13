import { cameraFor, deepWater, marineSnow, projectPlane } from "./planetCamera";
import { brightness, clickLights } from "./planetMotion";
import type { Planet } from "./planetMotion";
import { dot, drawClione, haze, sheet } from "./planetSurface";
import { drawSpray } from "./clioneSpray";

type Brush = CanvasRenderingContext2D;
const cyan = "93 230 255";

// Pale shafts from the surface fade into two silhouettes of the seabed.
// These are painted only once; neither camera movement nor wingbeats rebuild them.
function ocean(ctx: Brush, random: () => number) {
  const sea = ctx.createLinearGradient(0, -.9, 0, .73);
  sea.addColorStop(0, "#166678");
  sea.addColorStop(.26, "#06425d");
  sea.addColorStop(.59, "#052339");
  sea.addColorStop(.87, "#041329");
  sea.addColorStop(1, "#030f20");
  ctx.fillStyle = sea;
  ctx.fillRect(-1.5, -1, 3, 2);
  haze(ctx, -.27, -.59, .94, "45 184 186", .35);
  haze(ctx, .54, .19, .74, "30 66 137", .3);
  ctx.save();
  ctx.rotate(.36);
  for (let i = 0; i < 36; i++) {
    const x = (random() - .5) * 2, w = .014 + random() * .13;
    const beam = ctx.createLinearGradient(x - w, 0, x + w, 0);
    const power = random() * .067;
    beam.addColorStop(0, "rgb(126 236 255 / 0)");
    beam.addColorStop(.46, `rgb(126 236 255 / ${power})`);
    beam.addColorStop(1, "rgb(126 236 255 / 0)");
    ctx.fillStyle = beam;
    ctx.fillRect(x - w, -1.35, w * 2, 2.7);
  }
  ctx.restore();
  const shade = ctx.createLinearGradient(0, -.75, 0, .75);
  shade.addColorStop(0, "#01152b00");
  shade.addColorStop(.57, "#03193164");
  shade.addColorStop(.88, "#03142ade");
  shade.addColorStop(1, "#020e20");
  ctx.fillStyle = shade;
  ctx.fillRect(-1.5, -1, 3, 2);
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.moveTo(-1.6, 1.05);
    for (let x = -1.6; x <= 1.62; x += .015) {
      const ridge = Math.min(1, Math.abs(x));
      const y = .56 + .085 * i - ridge * .32 + Math.sin(x * 18 + i) * .033;
      ctx.lineTo(x, y - random() * .024);
    }
    ctx.lineTo(1.6, 1.05);
    ctx.fillStyle = i ? "#010d1bbd" : "#03132894";
    ctx.fill();
  }
}

function bubble(ctx: Brush, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  const rim = ctx.createRadialGradient(0, 0, .45, 0, 0, 1);
  rim.addColorStop(0, "#67d3ff08");
  rim.addColorStop(.82, "#8deeff3b");
  rim.addColorStop(1, "#aafaffbd");
  dot(ctx, 0, 0, 1, rim);
  ctx.beginPath();
  ctx.arc(0, 0, .75, 3.56, 4.76);
  ctx.strokeStyle = "#d5ffff";
  ctx.lineWidth = .2;
  ctx.stroke();
  dot(ctx, .43, .54, .12, "#d2ffff");
  ctx.restore();
}

// Stable positions in world space. Tiny suspended particles far away,
// brighter beads and clusters of air bubbles nearer the camera.
function waterLayer(layer: typeof deepWater) {
  const far = layer === deepWater;
  const height = layer.span, width = height * 1.5;
  const resolution = far ? 480 : 400;
  const ctx = sheet(width * resolution, height * resolution);
  ctx.scale(resolution, resolution);
  ctx.translate(width / 2, height / 2);
  let seed = far ? 573 : 937;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  if (far) ocean(ctx, random);
  for (let i = 0; i < (far ? 240 : 56) * width * height; i++) {
    const x = (random() - .5) * width, y = (random() - .5) * height;
    const power = random() ** 2;
    ctx.globalAlpha = .15 + power * .46;
    if (far) dot(ctx, x, y, .00075 + power * .0012, "#a8e7f5");
    else if (power > .87) haze(ctx, x, y, .003 + random() * .012, "76 211 238", .58);
    else dot(ctx, x, y, .001 + power * .0028, "#b3ffff");
  }
  if (!far) {
    ctx.globalAlpha = .58;
    for (const [x, y, size] of [[-.53, .13, .018], [.48, -.19, .014], [.57, .29, .01],
      [-.39, -.31, .01], [-.91, -.25, .011], [.88, -.04, .02], [.18, .53, .013]]) {
      bubble(ctx, x, y, size);
      bubble(ctx, x + .024, y - .038, size * .49);
      bubble(ctx, x - .017, y - .061, size * .24);
    }
  }
  return { ...layer, image: ctx.canvas };
}

function diveLight(ctx: Brush, x: number, y: number) {
  haze(ctx, x, y, .135, "255 193 72", .42);
  haze(ctx, x, y, .057, "255 236 151", .87);
  dot(ctx, x, y, .014, "#fffde1");
  ctx.beginPath();
  ctx.arc(x, y, .022, 0, Math.PI * 2);
  ctx.strokeStyle = "#ffffd6cc";
  ctx.lineWidth = .002;
  ctx.stroke();
}

export function createPlanetRenderer(ctx: Brush) {
  let layers: ReturnType<typeof waterLayer>[] | undefined;
  const swimmer = sheet(1);
  return (p: Planet, now: number, reduced: boolean) => {
    const { width, height } = ctx.canvas;
    const aspect = width / height;
    const camera = cameraFor(p, aspect);
    ctx.setTransform(height, 0, 0, height, 0, 0);
    layers ??= [waterLayer(deepWater), waterLayer(marineSnow)];
    for (const { depth, span, image } of layers) {
      const { x, y, scale } = projectPlane(camera, depth);
      const h = span * scale, w = h * 1.5;
      ctx.drawImage(image, x - w / 2, y - h / 2, w, h);
    }
    const { x, y, scale } = projectPlane(camera);
    const lit = p.star.until > now;
    const [left, right] = clickLights(p.flash, now);
    const flash = (left + right) * (reduced ? .59 : .93);
    const mix = right / (left + right || 1);
    const tint = `${93 + mix * 162} ${230 - mix * 52} ${255 - mix * 150}`;
    const sources: [number, number, number, string][] = [];
    if (lit) sources.push([p.star.x * aspect - x, p.star.y - y, .86, "255 227 145"]);

    for (const [edge, glow] of p.lights) {
      const energy = brightness(glow, now);
      const dx = edge.includes("left") ? -1 : edge.includes("right") ? 1 : 0;
      const dy = edge.includes("top") ? -1 : edge.includes("bottom") ? 1 : 0;
      const ox = (1 + dx) * aspect / 2, oy = (1 + dy) / 2;
      const reach = .13 + energy * .42;
      const gradient = dx && dy
        ? ctx.createRadialGradient(ox, oy, 0, ox, oy, reach * 1.36)
        : ctx.createLinearGradient(ox, oy, ox - dx * reach, oy - dy * reach);
      gradient.addColorStop(0, `rgb(223 254 255 / ${Math.min(1, energy * 1.65)})`);
      gradient.addColorStop(.025, `rgb(94 232 255 / ${energy})`);
      gradient.addColorStop(.19, `rgb(69 163 255 / ${energy * .66})`);
      gradient.addColorStop(1, "rgb(62 101 255 / 0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, aspect, 1);
      sources.push([dx * aspect, dy, energy, cyan]);
    }

    // Composite incident light only onto the translucent animal. Its drawing
    // buffer is reused at every magnification, including during a held pinch.
    const size = Math.max(256, Math.min(820, height));
    if (swimmer.canvas.width !== size) swimmer.canvas.width = swimmer.canvas.height = size;
    swimmer.setTransform(size / 500, 0, 0, size / 500, size / 2, size / 2);
    swimmer.clearRect(-250, -250, 500, 500);
    const phase = reduced ? 0 : now * (2 * Math.PI / 3700);
    drawClione(swimmer, p.basis, phase);
    swimmer.save();
    swimmer.globalCompositeOperation = "source-atop";
    for (const [dx, dy, energy, color] of sources) {
      const distance = Math.max(.04, Math.hypot(dx, dy));
      haze(swimmer, 152 * dx / distance, 152 * dy / distance, 235 + energy * 100, color, energy * .92);
    }
    if (flash) {
      swimmer.fillStyle = `rgb(${tint} / ${flash * .66})`;
      swimmer.fillRect(-250, -250, 500, 500);
    }
    swimmer.restore();

    ctx.save();
    ctx.translate(x, y);
    haze(ctx, 0, 0, .31 * scale, "52 185 244", .21);
    if (flash) haze(ctx, 0, 0, .35 * scale, tint, flash * .78);
    ctx.drawImage(swimmer.canvas, -.25 * scale, -.25 * scale, .5 * scale, .5 * scale);
    if (p.rockets.length) drawSpray(ctx, p, now, reduced, x, y, scale, aspect);
    ctx.restore();
    if (lit) diveLight(ctx, p.star.x * aspect, p.star.y);
  };
}
