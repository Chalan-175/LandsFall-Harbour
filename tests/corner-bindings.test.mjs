import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";
import { renderToStaticMarkup } from "react-dom/server";
import { bindingLabel } from "../src/keymapPresentation.ts";
import { hasGestureBindings, cornerTapForSwipe, legacyCornerButton } from "../src/trackpadGestures.ts";

test("corner virtual positions append to the existing layout and preserve old profiles", () => {
  for (const n of [58, 72, 74, 76, 78, 82]) assert.ok(hasGestureBindings(n));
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
