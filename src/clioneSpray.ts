import { flightTime } from "./planetMotion";
import type { Planet } from "./planetMotion";
import { dot, haze } from "./planetSurface";

type Brush = CanvasRenderingContext2D;
const turns = { right: 0, down: 1, left: 2, up: 3 };

function droplet(ctx: Brush) {
  const water = ctx.createLinearGradient(0, -1, 0, 1);
  water.addColorStop(0, "#b7ffff");
  water.addColorStop(.48, "#29bded");
  water.addColorStop(.78, "#0584dd");
  water.addColorStop(1, "#7ceaef");
  ctx.fillStyle = water;
  ctx.beginPath();
  ctx.moveTo(-1.58, 0);
  ctx.bezierCurveTo(-.82, -.13, -.58, -.96, .18, -.96);
  ctx.bezierCurveTo(1.42, -.96, 1.42, .96, .18, .96);
  ctx.bezierCurveTo(-.58, .96, -.82, .13, -1.58, 0);
  ctx.fill();
  ctx.lineWidth = .095;
  ctx.strokeStyle = "#daffff";
  ctx.stroke();
  dot(ctx, .33, -.47, .18, "#fff");
}

function pearl(ctx: Brush) {
  haze(ctx, 0, 0, 2.75, "217 91 255", .76);
  const glow = ctx.createRadialGradient(.2, -.16, .1, 0, 0, 1);
  glow.addColorStop(0, "#fffef2");
  glow.addColorStop(.47, "#fff1fc");
  glow.addColorStop(.76, "#ff9df5");
  glow.addColorStop(1, "#993aff");
  dot(ctx, 0, 0, 1, glow);
}

export function drawSpray(ctx: Brush, p: Planet, now: number, reduced: boolean,
  x: number, y: number, scale: number, aspect: number) {
  const [, axis] = p.basis;
  for (const launch of p.rockets) {
    const turn = turns[launch.direction];
    const progress = Math.min(1, (now - launch.at) / (reduced ? 240 : flightTime));
    const glowing = launch.fingers === 4;
    // Follow the outline of the body as it turns. The wings move freely
    // without changing the horizontal or vertical path of the shot.
    const start = (.063 + .115 * axis[turn % 2] ** 2) * scale;
    const size = (glowing ? .035 : .025) * Math.sqrt(scale);
    const run = [aspect - x, 1 - y, x, y][turn] - start;
    const travel = reduced ? Math.min(.06, Math.max(0, run - 2 * size) / 2) : (run + size) * progress * 1.18;
    ctx.save();
    ctx.rotate(turn * Math.PI / 2);
    ctx.translate(start + size + travel, 0);
    ctx.scale(size, size);
    ctx.globalAlpha = Math.min(1, 4 * (1 - progress));
    if (glowing) pearl(ctx);
    else droplet(ctx);
    ctx.restore();
  }
}
