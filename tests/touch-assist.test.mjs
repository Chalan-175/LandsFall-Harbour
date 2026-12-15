// Node 24: node --test tests/touch-assist.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import protobuf from "protobufjs/minimal.js";
import { createServer } from "vite";
import { renderToStaticMarkup } from "react-dom/server";
import { decodeTrackpadReply, defaultTrackpadSettings, encodeTrackpadRequest,
  equalTrackpadSettings, validateTrackpadSettings } from "../src/trackpadSettingsProtocol.ts";
import { defaultTouchAssistSettings } from "../src/touchAssist.ts";

const { Reader, Writer } = protobuf;
const uint = (w, field, value) => w.uint32(field * 8).uint32(value);
const nested = (w, field, body) => w.uint32(field * 8 + 2).bytes(body.finish());
const limits = (min, max) => uint(uint(Writer.create(), 1, min), 2, max);

function capabilities(extensions = {}) {
  const w = Writer.create();
  for (const [field, value] of Object.entries({ 1: 4, 2: 1, 4: 2, 21: 5, ...extensions })) {
    if (Array.isArray(value)) nested(w, field, limits(...value));
    else uint(w, field, value);
  }
  for (const field of [5, 6, 7, 8, 9, 10, 11, 12, 20]) nested(w, field, limits(1, 2000));
  return decodeTrackpadReply(nested(Writer.create(), 2, w).finish()).capabilities;
}

function snapshot(extensions = {}) {
  const message = Writer.create().uint32(33).fixed64(123);
  for (const field of [1, 2, 17]) {
    const w = Writer.create();
    for (const [key, value] of Object.entries({ 1: 2, 2: 100, ...extensions })) uint(w, key, value);
    nested(message, field, w);
  }
  for (const field of [12, 13]) nested(message, field, Writer.create());
  return decodeTrackpadReply(nested(Writer.create(), 3, message).finish()).snapshot;
}

function apply(touchAssist) {
  const request = Reader.create(encodeTrackpadRequest("applyTemporary", {
    ...defaultTrackpadSettings(), cursorSensitivityPercent: 125, touchAssist,
  }, "123", 2));
  assert.equal(request.uint32(), 26);
  const body = Reader.create(request.bytes());
  assert.equal(request.uint32(), 56);
  assert.equal(request.uint32(), 2); // BT2, not USB
  assert.equal(body.uint32(), 10);
  const settings = Reader.create(body.bytes());
  const result = {};
  while (settings.pos < settings.len) {
    const field = settings.uint32() >>> 3;
    const value = settings.uint32();
    if (field === 2) assert.equal(value, 125);
    if (field >= 16) result[field] = value;
  }
  return result;
}

// Exercise the actual React controls without a browser or a USB device.
const server = await createServer({ configFile: false, esbuild: { jsx: "automatic" },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const { default: TouchAssistPanel } = await server.ssrLoadModule("/src/TouchAssistPanel.tsx")
  .finally(() => server.close());

function panel(caps, touchAssist, change = () => {}) {
  return TouchAssistPanel({ capabilities: caps, draft: { touchAssist }, disabled: false, change });
}

function controls(element, type) {
  if (Array.isArray(element)) return element.flatMap(item => controls(item, type));
  if (!element?.props) return [];
  return element.type === type ? [element.props] : controls(element.props.children, type);
}

const cursor = { 24: 1, 25: [10, 300], 26: 90, 27: [50, 99], 28: 92 };
const inertiaDefaults = {
  cursorInertiaDisabled: true, cursorInertiaStrengthPercent: 0, cursorInertiaDecayPercent: 0,
};

test("old firmware: no assist values or controls invented, even with independent status support", () => {
  const caps = capabilities({ 23: 1 });
  const { applied } = snapshot();
  assert.equal(caps.touchAssist, undefined);
  assert.equal(applied.touchAssist, undefined);
  assert.equal(panel(caps), null);
  assert.deepEqual(apply(applied.touchAssist), {});
  assert.equal(validateTrackpadSettings(defaultTrackpadSettings(), caps), null);
  assert.ok(validateTrackpadSettings({ ...defaultTrackpadSettings(), touchAssist: inertiaDefaults }, caps));
});

test("applied, saved and runtime values round-trip explicit zero/false when changing sensitivity", () => {
  const values = { 16: 0, 17: 0, 18: 82 };
  const { applied, saved, runtimeSettings } = snapshot(values);
  for (const settings of [applied, saved, runtimeSettings]) {
    assert.equal(settings.touchAssist.cursorInertiaDisabled, false);
    assert.deepEqual(apply(settings.touchAssist), values);
  }
  assert.deepEqual(apply({ cursorInertiaDisabled: false }), { 16: 0 });
  assert.equal(equalTrackpadSettings(applied, snapshot({ 17: 0, 18: 82 }).applied), false);
});

test("inertia defaults off; toggling the checkbox alone enables a full reset", () => {
  const caps = capabilities(cursor);
  assert.deepEqual(defaultTouchAssistSettings(caps.touchAssist), inertiaDefaults);
  let current = inertiaDefaults;
  const view = () => panel(caps, current, next => { current = next; });
  assert.equal(controls(view(), "button")[0].disabled, true);
  controls(view(), "input")[0].onChange({ target: { checked: true } });
  assert.deepEqual(apply(current), { 16: 0, 17: 0, 18: 0 });
  assert.equal(controls(view(), "button")[0].disabled, false);
  assert.match(renderToStaticMarkup(view()), /慣性で進む距離/);
  controls(view(), "button")[0].onClick();
  assert.deepEqual(apply(current), { 16: 1, 17: 0, 18: 0 });
});

test("reject invalid types, future fields, unsupported controls and invalid nonzero values", () => {
  const check = touchAssist => validateTrackpadSettings({ ...defaultTrackpadSettings(), touchAssist }, capabilities(cursor));
  for (const invalid of [null, [], { unknown: 0 }, { cursorInertiaDisabled: 0 }, { cursorInertiaDecayPercent: 49 },
      { cursorInertiaStrengthPercent: 301 }, { precisionSpeedPercent: 0 }, { cornerTopInnerAction: 0 }]) {
    assert.ok(check(invalid), JSON.stringify(invalid));
  }
  assert.equal(check(inertiaDefaults), null);
  assert.equal(check({ cursorInertiaDecayPercent: 99 }), null);
});

const precision = { 29: [10, 90] };

test("precision off is exactly one arrow step away from 10%, never a request for 5%", () => {
  const caps = capabilities({ ...cursor, ...precision });
  let current = { ...inertiaDefaults, precisionSpeedPercent: 0 };
  const slider = () => controls(panel(caps, current, next => { current = next; }), "input").at(-1);
  const move = sign => {
    const { onChange, value, step } = slider();
    onChange({ target: { valueAsNumber: value + sign * step } });
  };
  assert.equal(slider()["aria-valuetext"], "オフ");
  move(1);
  assert.equal(current.precisionSpeedPercent, 10);
  move(1);
  assert.equal(current.precisionSpeedPercent, 15);
  move(-1);
  move(-1);
  assert.deepEqual(apply(current), { 16: 1, 17: 0, 18: 0, 19: 0 });
  assert.equal(slider()["aria-valuetext"], "オフ");
  const check = precisionSpeedPercent => validateTrackpadSettings({
    ...defaultTrackpadSettings(), touchAssist: { precisionSpeedPercent },
  }, caps);
  for (const value of [0, 10, 90]) assert.equal(check(value), null);
  for (const value of [5, 91, 10.5]) assert.ok(check(value));
});

test("precision is independent of cursor inertia capabilities and does not expose guard controls", () => {
  const caps = capabilities(precision);
  const html = renderToStaticMarkup(panel(caps, { precisionSpeedPercent: 70 }));
  assert.match(html, /70 %/);
  assert.doesNotMatch(html, /角タップ|打鍵|慣性/);
  assert.deepEqual(apply(defaultTouchAssistSettings(caps.touchAssist)), { 19: 0 });
  assert.doesNotMatch(renderToStaticMarkup(panel(capabilities(cursor), inertiaDefaults)), /指を足した|角タップ|打鍵/);
  assert.deepEqual(apply(snapshot({ 19: 60 }).applied.touchAssist), { 19: 60 });
});

const edge = { 31: [100, 3000], 32: 600, 33: [30, 200], 34: 80 };
const typing = { 30: [50, 1000], 37: 300 };
const corners = { 35: 5, 36: 120 };
const allFeatures = capabilities({ ...cursor, ...precision, ...typing, ...corners });

test("each firmware stage only offers the features it advertises", () => {
  const html = (features, values) => renderToStaticMarkup(panel(capabilities(features), values));
  assert.doesNotMatch(html(cursor), /角タップ|打鍵|指を足した|<svg/);
  assert.doesNotMatch(html({ ...cursor, ...precision }), /角タップ|打鍵|<svg/);
  assert.doesNotMatch(html(typing), /角タップ|外側端|<svg/);
  assert.match(html(typing), /打鍵ガード/);
  assert.equal(panel(capabilities(edge)), null);
  assert.doesNotMatch(html({ ...edge, ...typing, ...corners }), /外側端|touch-assist-guard/);
  assert.doesNotMatch(html(corners), /外側端|打鍵/);
  assert.equal((html(corners).match(/<select/g) ?? []).length, 4);
  assert.equal((html(corners, { cornerTopInnerAction: 1 }).match(/class="touch-assist-corner"/g) ?? []).length, 2);
  assert.equal(panel(capabilities({ 33: [30, 200], 34: 80 })), null);
});

test("editing a corner preserves other settings, then reset restores supported defaults only", () => {
  const values = { 16: 0, 17: 125, 18: 95, 19: 40, 20: 300, 24: 1, 25: 2, 26: 3, 27: 4 };
  let current = snapshot(values).applied.touchAssist;
  const view = () => panel(allFeatures, current, next => { current = next; });
  assert.equal(validateTrackpadSettings({ ...defaultTrackpadSettings(), touchAssist: current }, allFeatures), null);
  assert.deepEqual(apply(current), values);
  controls(view(), "select")[2].onChange({ target: { value: "0" } });
  assert.deepEqual(apply(current), { ...values, 26: 0 });
  controls(view(), "button")[0].onClick();
  assert.deepEqual(apply(current), { 16: 1, 17: 0, 18: 0, 19: 0, 20: 0, 24: 0, 25: 0, 26: 0, 27: 0 });
  assert.equal(controls(view(), "button")[0].disabled, true);
});

test("reset and restore cannot invent features on a partially supported keyboard", () => {
  assert.deepEqual(apply(defaultTouchAssistSettings(capabilities(typing).touchAssist)), { 20: 0 });
  assert.deepEqual(apply(snapshot({ 20: 250, 21: 550, 22: 1, 23: 100 }).applied.touchAssist), { 20: 250 });
  assert.deepEqual(apply(defaultTouchAssistSettings(capabilities(corners).touchAssist)), { 24: 0, 25: 0, 26: 0, 27: 0 });
  const check = (touchAssist, caps = allFeatures) => validateTrackpadSettings({ ...defaultTrackpadSettings(), touchAssist }, caps);
  assert.ok(check({ edgeTypingGuardDisabled: false }, capabilities(typing)));
  assert.ok(check({ cornerTopOuterAction: 0 }, capabilities(edge)));
  for (const invalid of [{ typingGuardMs: 49 }, { edgeTypingGuardMs: 3001 }, { edgeGuardWidthTenthMm: 29 },
      { edgeTypingGuardDisabled: 1 }, { cornerBottomOuterAction: 5 }, { cornerBottomInnerAction: -1 }]) {
    assert.ok(check(invalid), JSON.stringify(invalid));
  }
});

test("profile guard duration uses the declared default, not an off switch, and can reset to zero", () => {
  const caps = capabilities(typing);
  let current = { typingGuardMs: 0 };
  const view = () => panel(caps, current, next => { current = next; });
  const slider = () => controls(view(), "input")[0];
  assert.equal(slider()["aria-valuetext"], "300 ms（既定）");
  assert.equal(slider().min, 50);
  assert.match(renderToStaticMarkup(view()), /ガードの待ち時間/);
  assert.doesNotMatch(renderToStaticMarkup(view()), /オフ|外側端|最後の打鍵から|最後のキーを離してから/);
  for (const valueAsNumber of [50, 350, 1000]) {
    slider().onChange({ target: { valueAsNumber } });
    assert.deepEqual(apply(current), { 20: valueAsNumber });
  }
  controls(view(), "button")[0].onClick();
  assert.deepEqual(apply(current), { 20: 0 });
  assert.equal(controls(panel(capabilities({ 30: [50, 1000] })), "input")[0]["aria-valuetext"], "オフ");
  assert.throws(() => capabilities({ ...typing, 37: 1100 }), /既定時間/);
});
