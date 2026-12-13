import test from "node:test";
import assert from "node:assert/strict";
import { cameraFor, deepWater, projectPlane, marineSnow } from "../src/planetCamera.ts";
import { createPlanet, maxZoom, planetCenter } from "../src/planetMotion.ts";

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test("the observatory frames a stationary origin with slower parallax and zoom at increasing depth", () => {
  const p = createPlanet();
  const aspect = 1.5;
  for (const scale of [1 / maxZoom, 1, maxZoom]) {
    p.scale = scale;
    for (const sign of [-1, 1]) {
      p.x = .5 + sign * .01;
      p.y = .5 - sign * .01;
      const camera = cameraFor(p, aspect);
      const swimmer = projectPlane(camera);
      const snow = projectPlane(camera, marineSnow.depth);
      const water = projectPlane(camera, deepWater.depth);
      close(swimmer.x, p.x * aspect);
      close(swimmer.y, p.y);
      close(swimmer.scale, scale);
      for (const [axis, center] of [["x", aspect / 2], ["y", .5]]) {
        const fraction = layer => (layer[axis] - center) / (swimmer[axis] - center);
        assert.ok(0 < fraction(water) && fraction(water) < fraction(snow) && fraction(snow) < 1);
      }
      if (scale === 1) {
        close(snow.scale, 1);
        close(water.scale, 1);
      } else {
        const fraction = layer => (layer.scale - 1) / (scale - 1);
        assert.ok(0 < fraction(water) && fraction(water) < fraction(snow) && fraction(snow) < 1);
      }
    }
  }
});

test("both underwater planes cover the whole 3:2 viewport at all pan and zoom limits", () => {
  const corners = [[0, 0], [1, 0], [0, 1], [1, 1]];
  for (const aspect of [1.49, 1.5, 1.51]) {
    for (const scale of [1 / maxZoom, 1, maxZoom]) {
      for (const [x, y] of corners) {
        const p = { ...createPlanet(), x, y, scale };
        const camera = cameraFor(p, aspect);
        const origin = projectPlane(camera);
        const center = planetCenter(p, aspect);
        close(origin.x, center.x * aspect);
        close(origin.y, center.y);
        for (const { depth, span } of [deepWater, marineSnow]) {
          const water = projectPlane(camera, depth);
          const half = span * water.scale / 2;
          assert.ok(water.x - half * 1.5 < 0 && water.x + half * 1.5 > aspect);
          assert.ok(water.y - half < 0 && water.y + half > 1);
        }
      }
    }
  }
});
