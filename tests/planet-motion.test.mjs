import test from "node:test";
import assert from "node:assert/strict";
import {
  advancePlanet, applyPlanetAction, brightness, clickLights, createPlanet,
  flashTime, flightTime, planetCenter, radius,
} from "../src/planetMotion.ts";

const send = (p, action, now = 0) => applyPlanetAction(p, action, now, 500);
const pinch = (p, direction, phase, now = 0) => send(p, { type: "pinch", direction, phase }, now);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

test("only actual pointer displacement lights the star; clicks use separate, smoothly blended lights", () => {
  const p = createPlanet();
  send(p, { type: "move", dx: 0, dy: 0 });
  assert.equal(advancePlanet(p, 10, false), false);
  send(p, { type: "move", dx: 50, dy: -25 }, 10);
  close(p.star.x, .38);
  close(p.star.y, .29);
  assert.ok(advancePlanet(p, 35, false));
  assert.equal(advancePlanet(p, 100, false), false);
  send(p, { type: "click", button: "left" }, 100);
  assert.deepEqual(clickLights(p.flash, 100), [0, 0]);
  assert.deepEqual(clickLights(p.flash, 136), [1, 0]);
  send(p, { type: "click", button: "right" }, 136);
  assert.deepEqual(clickLights(p.flash, 136), [1, 0]);
  assert.deepEqual(clickLights(p.flash, 154), [.5, .5]);
  assert.deepEqual(clickLights(p.flash, 172), [0, 1]);
  assert.equal(advancePlanet(p, 136 + flashTime, false), false);
  assert.equal(p.flash, null);
});

test("the surface rolls opposite each wheel axis, including diagonal input, at the original speed", () => {
  for (const [dx, dy] of [[15, 0], [-15, 0], [0, 15], [0, -15], [9, -12]]) {
    const p = createPlanet();
    const front = p.basis.map(axis => axis[2]); // Local coordinates of the visible centre.
    applyPlanetAction(p, { type: "scroll", dx, dy }, 0, 750, 500);
    assert.equal(advancePlanet(p, 20, true), false);
    const project = component => p.basis.reduce((sum, axis, i) => sum + front[i] * axis[component], 0);
    close(project(0), -dx / 15 * Math.sin(.09));
    close(project(1), -dy / 15 * Math.sin(.09));
    close(project(2), Math.cos(.09));
  }
});

test("a twist still turns clockwise or anticlockwise and keeps the projected normal's depth", () => {
  const p = createPlanet();
  const before = p.basis;
  for (let i = 0; i < 3; i++) send(p, { type: "rotate", direction: "cw" });
  advancePlanet(p, 10, true);
  const [x, y, z] = p.basis[1];
  close(z, before[1][2]);
  close(Math.atan2(y, x) - Math.atan2(before[1][1], before[1][0]), Math.PI / 5);
  for (let i = 0; i < 3; i++) send(p, { type: "rotate", direction: "ccw" });
  for (let t = 0; t < 1000; t += 16) advancePlanet(p, t, false);
  assert.equal(advancePlanet(p, 1000, false), false);
  p.basis.flat().forEach((n, i) => close(n, before.flat()[i]));
});

test("each pinch adds one small reciprocal step and the lens holds its framing between gestures", () => {
  for (const direction of ["out", "in"]) {
    const p = createPlanet();
    const sign = direction === "out" ? 1 : -1;
    for (let i = 0; i < 12; i++) {
      const at = i * 1500;
      const start = p.scale;
      const target = 2 ** (sign * (i + 1) / 12);
      pinch(p, direction, "pulse", at);
      assert.ok(advancePlanet(p, at, false));
      close(p.scale, start);
      let previous = start;
      for (const elapsed of [30, 80, 110, 160, 190]) {
        assert.ok(advancePlanet(p, at + elapsed, false));
        assert.ok((p.scale - previous) * sign > 0);
        assert.ok((target - p.scale) * sign > 0, "no overshoot");
        previous = p.scale;
      }
      assert.equal(advancePlanet(p, at + 195, false), false);
      close(p.scale, target);
      assert.equal(advancePlanet(p, at + 1499, false), false);
      close(p.scale, target);
    }
    close(p.scale, direction === "out" ? 2 : .5);
  }
});

test("taps, bursts and holds use identical camera ramps and constant cruise speed in either direction", () => {
  for (const direction of ["out", "in"]) {
    const sign = direction === "out" ? 1 : -1;
    const profile = (count, held) => {
      const p = createPlanet();
      if (held) pinch(p, direction, "start");
      else for (let n = 0; n < count; n++) pinch(p, direction, "pulse");
      const samples = [];
      for (let t = 0; t <= count * 110 + 84; t++) {
        if (held && t === count * 110) pinch(p, direction, "end", t);
        advancePlanet(p, t, false);
        samples.push(sign * 12 * Math.log2(p.scale));
      }
      assert.equal(advancePlanet(p, count * 110 + 85, false), false);
      close(samples.at(-1), count);
      return samples;
    };
    const single = profile(1, false);
    for (const samples of [single, profile(6, true), profile(12, false)]) {
      for (let i = 0; i <= 84; i++) {
        close(samples[i], single[i]);
        close(samples.at(-1) - samples.at(-1 - i), single[i]);
      }
      for (let i = 84; i < samples.length - 85; i++) close(samples[i + 1] - samples[i], 1 / 110);
    }
  }
});

test("one reverse pulse brakes an active burst without waiting for queued steps", () => {
  for (const direction of ["out", "in"]) {
    const sign = direction === "out" ? 1 : -1;
    const opposite = direction === "out" ? "in" : "out";
    const p = createPlanet();
    for (let i = 0; i < 12; i++) pinch(p, direction, "pulse");
    advancePlanet(p, 330, false);
    const start = p.scale;
    pinch(p, opposite, "pulse", 330);
    const position = ms => {
      advancePlanet(p, 330 + ms, false);
      return sign * Math.log2(p.scale / start);
    };
    close(position(0), 0);
    const braking = position(30), peak = position(42);
    assert.ok(peak > braking && braking > 0 && peak < .02);
    close(position(54), braking);
    close(position(84), 0);
    assert.ok(position(110) < 0);
    const stopped = position(195);
    close(position(3000), stopped);
    assert.ok(stopped < 0);
  }
});

test("a burst is accumulated but speed limited; extra input at a stop never traps a reversal", () => {
  for (const direction of ["out", "in"]) {
    const p = createPlanet();
    const opposite = direction === "out" ? "in" : "out";
    const sign = direction === "out" ? 1 : -1;
    for (let i = 0; i < 100; i++) pinch(p, direction, "pulse");
    let previous = 0;
    for (let t = 16; t <= 1700; t += 16) {
      advancePlanet(p, t, false);
      const excursion = sign * Math.log2(p.scale);
      assert.ok(excursion >= previous && excursion <= 1);
      assert.ok(excursion - previous < .013, "no jump even when input is batched");
      previous = excursion;
    }
    close(previous, 1);
    pinch(p, direction, "start", 1800);
    assert.equal(advancePlanet(p, 9000, false), false, "holding at the stop is idle");
    pinch(p, direction, "end", 9200);
    pinch(p, opposite, "pulse", 9200);
    advancePlanet(p, 9250, false);
    assert.ok(sign * Math.log2(p.scale) < 1);
    assert.equal(advancePlanet(p, 9700, false), false);
    close(p.scale, 2 ** (sign * 11 / 12));
  }
});

test("reversal at an exact step boundary is independent of the display refresh rate", () => {
  for (const interval of [6.95, 8.33, 15.5, 33.33, 1000]) {
    const p = createPlanet();
    pinch(p, "out", "pulse");
    pinch(p, "out", "pulse");
    for (let t = interval; t < 152; t += interval) advancePlanet(p, t, false);
    // The first step is visible and exactly one more is pending.
    pinch(p, "in", "pulse", 152);
    assert.equal(advancePlanet(p, 350, false), false);
    close(p.scale, 2 ** ((42 / 110) / 12));
  }
});

test("brief holds count once; longer holds advance continuously and coast only to the release position", () => {
  for (const direction of ["out", "in"]) {
    const sign = direction === "out" ? 1 : -1;
    for (const elapsed of [0, 25, 110, 132, 660, 1320, 5000]) {
      const p = createPlanet();
      pinch(p, direction, "start");
      advancePlanet(p, elapsed, false);
      const current = p.scale;
      pinch(p, direction, "end", elapsed);
      advancePlanet(p, elapsed, false);
      close(p.scale, current);
      assert.equal(advancePlanet(p, elapsed + 500, false), false);
      const steps = Math.min(12, Math.max(1, elapsed / 110));
      close(p.scale, 2 ** (sign * steps / 12));
      if (elapsed >= 110) assert.ok(Math.abs(Math.log2(p.scale / current)) < .035);
      advancePlanet(p, 8000, false);
      close(p.scale, 2 ** (sign * steps / 12));
    }
  }
});

test("reversing mid-burst is smooth, frame-rate independent and ignores an obsolete release", () => {
  function sample(interval) {
    const p = createPlanet();
    for (let n = 0; n < 10; n++) pinch(p, "out", "pulse", n * 10);
    for (let t = 100; t < 330; t += interval) advancePlanet(p, t, false);
    advancePlanet(p, 330, false);
    const before = p.scale;
    pinch(p, "in", "start", 330);
    advancePlanet(p, 330, false);
    close(p.scale, before);
    pinch(p, "out", "end", 350);
    for (let t = 355; t < 540; t += interval) advancePlanet(p, t, false);
    advancePlanet(p, 540, false);
    assert.ok(p.scale < before);
    const reversing = p.scale;
    pinch(p, "in", "end", 800);
    advancePlanet(p, 1400, false);
    assert.ok(p.scale < 1);
    return [before, reversing, p.scale];
  }
  const baseline = sample(1000);
  for (const interval of [8, 16, 33]) sample(interval).forEach((k, i) => close(k, baseline[i]));
});

test("reduced motion skips inertia, drag and rotation preserve zoom, and session exit resets it", () => {
  const p = createPlanet();
  pinch(p, "in", "pulse");
  pinch(p, "out", "pulse");
  assert.equal(advancePlanet(p, 0, true), false);
  close(p.scale, 1);
  for (let i = 0; i < 6; i++) pinch(p, "out", "pulse");
  assert.equal(advancePlanet(p, 0, true), false);
  close(p.scale, Math.SQRT2);
  pinch(p, "in", "start", 100);
  advancePlanet(p, 430, true);
  pinch(p, "in", "end", 430);
  assert.equal(advancePlanet(p, 430, true), false);
  close(p.scale, 2 ** .25);
  send(p, { type: "pan", dx: 100, dy: -45 }, 500);
  send(p, { type: "scroll", dx: -12, dy: 22 }, 500);
  send(p, { type: "pan-end" }, 600);
  for (let t = 610; t < 1500; t += 16) advancePlanet(p, t, false);
  assert.equal(advancePlanet(p, 1500, false), false);
  close(p.scale, 2 ** .25);
  close(p.x, .5);
  close(p.y, .5);
  pinch(p, "out", "start", 1600);
  advancePlanet(p, 1800, false);
  send(p, { type: "release" }, 1801);
  assert.equal(advancePlanet(p, 3000, false), false);
  close(p.scale, 1);
  pinch(p, "out", "pulse", 3050);
  advancePlanet(p, 3600, false);
  close(p.scale, 2 ** (1 / 12));
});

test("the 3:2 field uses both axes without stretching pointer travel", () => {
  const p = createPlanet();
  const act = action => applyPlanetAction(p, action, 0, 750, 500);
  act({ type: "move", dx: 75, dy: 75 });
  close(p.star.x, .28 + .10);
  close(p.star.y, .34 + .15);
  act({ type: "pan", dx: 10_000, dy: 10_000 });
  close((1 - p.x) * 750, (1 - p.y) * 500);
  close((1 - p.y) * 500, (radius + .02) * 500);
  const { x, y } = p;
  act({ type: "pan", dx: -60, dy: -60 });
  close(p.x, x - 60 / 750);
  close(p.y, y - 60 / 500);
});

test("panning slows towards every edge without sticking, even when enlarged", () => {
  for (const sign of [-1, 1]) {
    const p = createPlanet();
    const move = amount => applyPlanetAction(p, { type: "pan", dx: amount * sign, dy: amount * sign }, 0, 750, 500);
    move(30);
    const first = p.x;
    move(30);
    assert.ok(Math.abs(p.x - first) < Math.abs(first - .5));
    move(10_000);
    const boundary = p.x;
    move(-8);
    close((boundary - p.x) * sign, 8 / 750);
    move(10_000);
    for (let i = 0; i < 64; i++) pinch(p, "out", "pulse");
    advancePlanet(p, 0, true);
    close(p.scale, 2);
    const { x, y } = planetCenter(p, 1.5);
    close(Math.min(x, 1 - x) * 1.5, radius * p.scale + .012);
    close(Math.min(y, 1 - y), radius * p.scale + .012);
    // Turning the swimmer must not shift the framing of its open wings.
    p.basis = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
    assert.deepEqual(planetCenter(p, 1.5), { x, y });
  }
});

test("the held camera pulls towards the centre and springs past it on release before settling", () => {
  const p = createPlanet();
  send(p, { type: "pan", dx: 180, dy: -85 });
  const x = p.x - .5, y = p.y - .5;
  assert.ok(advancePlanet(p, 400, false));
  assert.ok(.5 < p.x && p.x < .5 + x);
  assert.ok(.5 > p.y && p.y > .5 + y);
  const releasedX = p.x - .5, releasedY = p.y - .5;
  send(p, { type: "pan-end" }, 400);
  advancePlanet(p, 400, false);
  close(p.x, .5 + releasedX);
  close(p.y, .5 + releasedY);
  advancePlanet(p, 560, false);
  assert.ok(p.x < .5 - releasedX * .15 && p.x > .5 - releasedX * .25);
  assert.ok(p.y > .5);
  close((p.x - .5) / (p.y - .5), releasedX / releasedY);
  advancePlanet(p, 725, false);
  assert.ok(p.x > .5 && p.x < .5 + releasedX * .06);
  assert.equal(advancePlanet(p, 1060, false), false);
  assert.equal(p.x, .5);
  assert.equal(p.y, .5);
});

test("drag and release are frame-rate independent and grabbing the returning planet cancels the old spring", () => {
  function move(interval) {
    const p = createPlanet();
    send(p, { type: "pan", dx: 100, dy: 0 });
    for (let t = 0; t < 210; t += interval) advancePlanet(p, t, false);
    send(p, { type: "pan", dx: 32, dy: 0 }, 210);
    send(p, { type: "pan-end" }, 250);
    for (let t = 250; t < 405; t += interval) advancePlanet(p, t, false);
    advancePlanet(p, 405, false);
    return p;
  }
  const p = move(8);
  close(p.x, move(34).x);
  close(p.x, move(1000).x);
  assert.ok(p.x < .5);
  const oldX = p.x;
  send(p, { type: "pan", dx: 2, dy: 0 }, 405);
  close(p.x, oldX + .004);
  advancePlanet(p, 620, false);
  assert.ok(p.x < .5 && p.x > oldX, "the previous bounce must not continue");
  assert.equal(advancePlanet(p, 10_000, false), false, "a held drag must not animate forever");
  assert.equal(p.x, .5);
});

test("reduced motion suppresses the rebound and an interrupted session cannot leave a displaced planet", () => {
  for (const type of ["pan-end", "release"]) {
    const p = createPlanet();
    send(p, { type: "pan", dx: -20, dy: 90 });
    send(p, { type }, 100);
    assert.equal(advancePlanet(p, 101, type === "pan-end"), false);
    assert.equal(p.x, .5);
    assert.equal(p.y, .5);
    assert.equal(p.drag, null);
  }
});

test("edge and corner beams accumulate independently and decay; releases clear all transient visuals", () => {
  const p = createPlanet();
  const first = { type: "light", edge: "left" };
  send(p, first);
  const previous = brightness(p.lights.get("left"), 10);
  send(p, first, 50);
  const reinforced = p.lights.get("left");
  assert.ok(brightness(reinforced, 60) > previous);
  send(p, { type: "light", edge: "bottom-right" }, 70);
  assert.equal(p.lights.get("left"), reinforced);
  assert.ok(brightness(reinforced, 400) < previous);
  assert.equal(advancePlanet(p, 1600, false), false);
  assert.equal(p.lights.size, 0);
  for (const fingers of [3, 4]) send(p, { type: "rocket", fingers, direction: "up" }, 1700);
  assert.deepEqual(p.rockets.map(r => r.fingers), [3, 4]);
  assert.equal(advancePlanet(p, 1700 + flightTime, false), false);
  pinch(p, "in", "start", 3000);
  send(p, first, 3000);
  send(p, { type: "rocket", fingers: 3, direction: "left" }, 3000);
  send(p, { type: "release" }, 3010);
  assert.equal(advancePlanet(p, 3020, false), false);
  assert.equal(p.scale, 1);
});
