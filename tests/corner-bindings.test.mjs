import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import { renderToStaticMarkup } from "react-dom/server";
import { bindingLabel } from "../src/keymapPresentation.ts";
import { gesturePairName, gesturePair, hasGestureBindings, cornerTapForSwipe, legacyCornerButton } from "../src/trackpadGestures.ts";

test("corner virtual positions append to the existing layout and preserve old profiles", () => {
  for (const n of [58, 72, 74, 76, 78, 82, 86]) assert.ok(hasGestureBindings(n));
  for (let i = 0; i < 4; i++) {
    assert.equal(gesturePairName(82 + i, true), `${i + 1}本指シングルタップ`);
    assert.deepEqual(gesturePair(82 + i), [82 + i]);
  }
  assert.equal(hasGestureBindings(85), false);
  assert.equal(hasGestureBindings(81), false);
  assert.deepEqual([65, 66, 67, 68, 69, 70].map(cornerTapForSwipe), [undefined, 78, 79, 80, 81, undefined]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(n => legacyCornerButton(n, "None")), [undefined, 2, 4, 8, 16, undefined]);
  for (const name of ["Key Press", "Mouse Key Press", "Transparent"]) assert.equal(legacyCornerButton(2, name), undefined);
});

test("mouse buttons use Japanese names in dropdowns, previews and compact legends", async () => {
  const server = await createServer({ configFile: false, esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  const { default: BindingParameters } = await server.ssrLoadModule("/src/BindingParameters.tsx")
    .finally(() => server.close());
  const names = ["左クリック", "右クリック", "中クリック", "戻る", "進む"];
  const detail = { displayName: "Mouse Key Press", metadata: [{
    param1: names.map((_, i) => ({ name: "MB" + (i + 1), constant: 1 << i })), param2: [],
  }] };
  for (const [i, name] of names.entries()) {
    const binding = { behaviorId: 2, param1: 1 << i, param2: 0 };
    assert.equal(bindingLabel(binding, detail, [], true), name);
    assert.equal(bindingLabel(binding, detail, []), "Mouse Key Press · " + name);
    const html = renderToStaticMarkup(BindingParameters({ binding, detail, layers: [], onChange() {} }));
    assert.ok(html.includes('value="' + (1 << i) + '" selected="">' + name));
    assert.doesNotMatch(html, /MB[1-5]/);
  }
});

test("single taps expose one binding editor and the PTP warning only on supported layouts", async () => {
  const server = await createServer({ configFile: false, esbuild: { jsx: "automatic" },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  const { default: Panel, mouseTapOptions } = await server.ssrLoadModule("/src/GestureSettingsPanel.tsx")
    .finally(() => server.close());
  assert.deepEqual(mouseTapOptions(86).map(option => option.label), ["タップホールド"]);
  assert.deepEqual(mouseTapOptions(0), mouseTapOptions(86));
  for (const count of [58, 72, 74, 76, 78, 82]) {
    assert.deepEqual(mouseTapOptions(count).map(option => option.bit), [1, 2, 4]);
  }
  const { createElement } = await import("react");
  const render = (gestureBindingCount, selected) => renderToStaticMarkup(createElement(Panel, {
    sources: [], sideMask: 1, showDiagram: true, showExtended: true, showRotation: true,
    gestureBindingCount, selected, unsavedBindings: new Set([85]), renderBindingEditor: pos => `binding-${pos}`,
  }));
  for (const count of [72, 74]) {
    assert.doesNotMatch(render(count, null), /TipTap|本指シングルタップ/);
  }
  assert.doesNotMatch(render(82, 66), /本指シングルタップ/);
  assert.doesNotMatch(render(82, null), /OS 側の操作と競合/);
  assert.match(render(86, null), /OS 側の操作と競合/);
  assert.match(render(86, 66), /binding-78/);
  for (let pos = 82; pos <= 85; pos++) {
    const html = render(86, pos);
    assert.equal(html.match(/OS 側の操作と競合/g)?.length, 1);
    assert.match(html, /該当するタップを None/);
    assert.deepEqual(html.match(/binding-\d+/g), [`binding-${pos}`]);
    assert.match(html, /4本指シングルタップ/);
  }
});
