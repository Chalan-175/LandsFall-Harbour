import type { Basis } from "./planetMotion";

type Brush = CanvasRenderingContext2D;
type Point = [number, number];
type Paint = string | CanvasGradient;
const tau = Math.PI * 2;

export function sheet(w: number, h = w) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext("2d")!;
}

export function haze(ctx: Brush, x: number, y: number, extent: number, color: string, intensity: number) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, extent);
  gradient.addColorStop(0, `rgb(${color} / ${intensity})`);
  gradient.addColorStop(.45, `rgb(${color} / ${intensity * .38})`);
  gradient.addColorStop(1, `rgb(${color} / 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - extent, y - extent, extent * 2, extent * 2);
}

export function dot(ctx: Brush, x: number, y: number, r: number, color: Paint) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, tau);
  ctx.fillStyle = color;
  ctx.fill();
}

function stroke(ctx: Brush, color: Paint, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function membrane(ctx: Brush, fill: Paint, opacity = 1) {
  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.fillStyle = fill;
  ctx.fill();
  stroke(ctx, "#87dfff32", 6);
  stroke(ctx, "#cbf8ffd9", 1.6);
  ctx.restore();
}

function point([u, v, w]: Basis, x: number, y: number, z: number): Point {
  return [u[0] * x + v[0] * y + w[0] * z, u[1] * x + v[1] * y + w[1] * z];
}

// The pair of parapodia flex in depth as well as sweeping up and down.
// Their trailing edges follow a little later than the leading edge.
function wing(ctx: Brush, basis: Basis, side: number, phase: number) {
  const sweep = Math.sin(phase);
  const reach = 211 - 38 * sweep * sweep;
  const rise = 70 * sweep;
  const trail = 61 * Math.sin(phase - .32);
  const depth = 52 * Math.cos(phase);
  const p = (x: number, y: number, z: number) => point(basis, side * x, y, z);
  const tip = p(reach, -55 + rise, depth);
  const light = ctx.createLinearGradient(...p(25, -56, 0), ...tip);
  light.addColorStop(0, "#eeffffd9");
  light.addColorStop(.26, "#b9ebffa6");
  light.addColorStop(.7, "#8fd8ff6b");
  light.addColorStop(.91, "#caf6ff91");
  light.addColorStop(1, "#f2ffffcd");
  ctx.beginPath();
  ctx.moveTo(...p(23, -68, 0));
  ctx.bezierCurveTo(...p(80, -95 + rise * .32, 10), ...p(reach, -147 + rise, depth - 14), ...tip);
  ctx.bezierCurveTo(...p(reach, 6 + rise, depth + 17),
    ...p(112, 27 + trail * .7, 25), ...p(46, -12, -3));
  ctx.quadraticCurveTo(...p(39, -19, 4), ...p(23, -68, 0));
  membrane(ctx, light);
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    ctx.beginPath();
    ctx.moveTo(...p(34, -58 + 17 * t, 0));
    ctx.bezierCurveTo(...p(107, -74 + t * 93 + rise * .32, 14),
      ...p(reach - 41, -105 + 98 * t + rise, depth - 7), ...p(reach + 6, -82 + rise + 63 * t, depth));
    stroke(ctx, i % 3 ? "#d5feff36" : "#f3ffff61", i % 3 ? 1 : 2.3);
  }
  ctx.restore();
}

function body(ctx: Brush, basis: Basis, phase: number) {
  const [, v, w] = basis;
  // Foreshorten the long axis, not the entire drawing. The cross-section
  // stays round even when looking straight down the length of the animal.
  const length = Math.hypot(v[0], v[1]);
  const axial = (side: number, end: number) => side * length + end * (1 - length);
  const curl = 15 * Math.sin(phase - .8) * length;
  const tail = axial(210, 63);
  ctx.save();
  ctx.rotate(Math.atan2(-v[0], v[1]));
  const gradient = ctx.createLinearGradient(-67, 0, 67, 0);
  gradient.addColorStop(0, "#d6feffb5");
  gradient.addColorStop(.12, "#aeeaff9c");
  gradient.addColorStop(.38, "#67caff45");
  gradient.addColorStop(.72, "#82b4fe4a");
  gradient.addColorStop(.94, "#9ce7ff84");
  gradient.addColorStop(1, "#ecffffcd");
  ctx.beginPath();
  ctx.moveTo(0, axial(-94, -63));
  ctx.bezierCurveTo(-66, axial(-92, -63), -76, axial(-15, -19), -53, axial(59, 35));
  ctx.bezierCurveTo(-33, axial(134, 58), curl - 23, tail, curl, tail);
  ctx.bezierCurveTo(curl + 22, tail, 34, axial(137, 58), 53, axial(59, 35));
  ctx.bezierCurveTo(76, axial(-15, -19), 66, axial(-92, -63), 0, axial(-94, -63));
  membrane(ctx, gradient);
  ctx.save();
  ctx.clip();
  haze(ctx, 0, -16 * length, 78, "255 124 74", .57);
  haze(ctx, curl, tail - 8, 66, "153 240 255", .42);
  const warm = ctx.createLinearGradient(0, -85, 0, 80);
  warm.addColorStop(0, "#ffdd8d");
  warm.addColorStop(.17, "#ff9035");
  warm.addColorStop(.53, "#ff482e");
  warm.addColorStop(.78, "#ff7c3d");
  warm.addColorStop(1, "#ffb8749a");
  // A warm, asymmetrical digestive gland is visible through the clear mantle.
  ctx.translate((w[0] * v[1] - w[1] * v[0]) * 14, 0);
  ctx.scale(1, axial(1, .53));
  ctx.fillStyle = warm;
  ctx.fill(new Path2D("M-3-89 C-9-69-38-66-37-26 C-39 10-15 20-6 56 C0 76 12 48 16 31 C34 4 46-30 24-57 C16-68 5-64-3-89"));
  ctx.fillStyle = "#cf25318f";
  ctx.fill(new Path2D("M-6-55 C-32-40-24-12-10 0 Q-1 10 3 32 Q9 20 17 9 C34-17 4-22-6-55"));
  haze(ctx, -14, -39, 27, "255 218 125", .84);
  ctx.restore();
  // The translucent ventral foot folds back from the collar in two lobes.
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, axial(1, .5));
    ctx.beginPath();
    ctx.moveTo(0, -79);
    ctx.bezierCurveTo(23, -87, 65, -46, 47, -9);
    ctx.bezierCurveTo(39, 8, 9, -32, 0, -79);
    membrane(ctx, "#edffff45", .78);
    ctx.restore();
  }
  ctx.beginPath();
  ctx.moveTo(-49, axial(-25, -19));
  ctx.quadraticCurveTo(-56, axial(20, 14), -26, axial(103, 44));
  stroke(ctx, "#efffff9c", 2.4);
  dot(ctx, curl, tail - 8, 4, "#ffb893dc");
  ctx.restore();
}

function head(ctx: Brush, basis: Basis) {
  const p = (x: number, y: number, z = 0) => point(basis, x, y, z);
  const [x, y] = p(0, -126);
  for (const side of [-1, 1]) {
    const tip = p(side * 46, -211, -8);
    ctx.beginPath();
    ctx.moveTo(...p(side * 13, -163));
    ctx.bezierCurveTo(...p(side * 33, -168), ...p(side * 40, -223), ...tip);
    ctx.bezierCurveTo(...p(side * 52, -199, -8), ...p(side * 51, -164), ...p(side * 47, -136));
    membrane(ctx, "#a6e6ff89");
    haze(ctx, ...tip, 20, "254 132 87", .42);
    dot(ctx, ...tip, 3, "#ffaf87");
  }
  const gel = ctx.createRadialGradient(x + 10, y + 5, 8, x, y, 57);
  gel.addColorStop(0, "#299edd3d");
  gel.addColorStop(.61, "#74cdff54");
  gel.addColorStop(.89, "#bcf1ff86");
  gel.addColorStop(1, "#e7ffffce");
  ctx.beginPath();
  ctx.arc(x, y, 55, 0, tau);
  membrane(ctx, gel);
  const [, v, w] = basis;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.atan2(-v[0], v[1]));
  ctx.translate(10 * (w[0] * v[1] - w[1] * v[0]), -8 * Math.hypot(v[0], v[1]));
  haze(ctx, 0, 0, 56, "255 115 44", .74);
  const cap = ctx.createRadialGradient(-12, -20, 2, 0, 0, 40);
  cap.addColorStop(0, "#ffdea2");
  cap.addColorStop(.45, "#ff984e");
  cap.addColorStop(.78, "#ff5b37ea");
  cap.addColorStop(1, "#ed4a3380");
  ctx.fillStyle = cap;
  ctx.fill(new Path2D("M-36-4 Q-32-37-9-30 Q-1-27 8-29 Q36-36 36-6 C35 9 18 6 9 19 Q3 29-4 19 C-14 5-37 13-36-4"));
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x, y, 47, 3.55, 4.62);
  stroke(ctx, "#ffffffdb", 3.4);
  dot(ctx, x - 32, y - 16, 4.4, "#ffffffbf");
  dot(ctx, x + 32, y + 23, 2.3, "#ffffffaa");
}

// Local units are thousandths of field height. Draw the farther wing and
// body parts first so yaw, pitch and roll never flatten a single billboard.
export function drawClione(ctx: Brush, basis: Basis, phase: number) {
  const [u, v] = basis;
  ctx.lineJoin = ctx.lineCap = "round";
  const near = u[2] > 0 ? 1 : -1;
  wing(ctx, basis, -near, phase);
  const sideView = Math.min(1, Math.max(0, (Math.abs(u[2]) - .15) * 2.3));
  if (sideView < 1) {
    ctx.globalAlpha = 1 - sideView;
    wing(ctx, basis, near, phase);
    ctx.globalAlpha = 1;
  }
  if (v[2] > 0) head(ctx, basis);
  body(ctx, basis, phase);
  if (v[2] <= 0) head(ctx, basis);
  if (sideView > 0) {
    ctx.globalAlpha = sideView;
    wing(ctx, basis, near, phase);
    ctx.globalAlpha = 1;
  }
}
