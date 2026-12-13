import { planetCenter } from "./planetMotion.ts";
import type { Planet } from "./planetMotion.ts";

// Rest distance and field height are both one world unit. The pan spring
// supplies the desired framing of the origin, not a position in space.
export function cameraFor(p: Planet, aspect: number) {
  const center = planetCenter(p, aspect);
  const distance = 1 / p.scale;
  return {
    aspect, distance,
    x: (.5 - center.x) * aspect * distance,
    y: (.5 - center.y) * distance,
  };
}

// Depth is measured behind the swimmer. Each plane is authored at its
// apparent size from the resting camera. Moving the eye, rather than scaling
// the whole image, produces both lateral parallax and different rates of zoom.
export function projectPlane(camera: ReturnType<typeof cameraFor>, depth = 0) {
  const distance = camera.distance + depth;
  return {
    x: camera.aspect / 2 - camera.x / distance,
    y: .5 - camera.y / distance,
    scale: (1 + depth) / distance,
  };
}

// Overscan covers the widest view plus simultaneous pan on both axes.
export const deepWater = { depth: 2.5, span: 2 };
export const marineSnow = { depth: .65, span: 3 };
