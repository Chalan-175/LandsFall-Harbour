// node --test tests/androidUsb.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "vite";

// Bundle the same vendor protobuf implementation as the app (its extensionless
// ESM imports cannot be loaded directly by Node).
const bundle = await build({
  configFile: false, logLevel: "silent", publicDir: false,
  build: { lib: { entry: "src/androidUsb.ts", formats: ["es"] }, minify: false, write: false },
});
const { androidUsbAvailable, connectAndroidUsb } = await import(
  "data:text/javascript;base64," + Buffer.from(bundle[0].output[0].code).toString("base64")
);

const pending = () => new Promise(() => {});
const ok = bytesWritten => ({ status: "ok", bytesWritten });
const incoming = bytes => ({ status: "ok", data: new DataView(Uint8Array.from(bytes).buffer) });
function response(frame, name = "LandsFall") {
  // The probe uses a three-byte varint request ID. Echo it with escaped bytes
  // intact and return a framed Response.request_response.core.get_device_info.
  assert.deepEqual([...frame.slice(-5)], [26, 2, 8, 1, 173]);
  assert.equal(frame[1], 8);
  const n = name.length;
  return [171, 10, n + 10, ...frame.slice(1, -5), 26, n + 4, 10, n + 2, 10, n, ...Buffer.from(name), 173];
}

function mock(modes = ["studio"]) {
  const serial = { requestPort() { throw new Error("native serial untouched"); } };
  const usb = new EventTarget();
  const packets = new Map();
  let out;
  const device = {
    vendorId: 0x1d50, productId: 0x615e, opened: false, closed: 0, writes: [],
    configuration: { interfaces: modes.flatMap((_, i) => [
      { interfaceNumber: i*2, alternate: { interfaceClass: 2, interfaceSubclass: 2 } },
      { interfaceNumber: i*2+1, alternate: { interfaceClass: 10,
        endpoints: ["in", "out"].map(direction => ({ direction, endpointNumber: i+1, packetSize: 64, type: "bulk" })) } },
    ]) },
    claimed: new Set(),
    async open() { this.opened = true; },
    async close() { this.closed++; this.opened = false; this.claimed.clear(); },
    async claimInterface(id) { this.claimed.add(id); },
    async releaseInterface(id) { this.claimed.delete(id); },
    async controlTransferOut(setup, data) {
      if (data) assert.deepEqual([...data], [212,48,0,0,0,0,8]);
      return ok(data?.length ?? 0);
    },
    async transferOut(ep, frame) {
      this.writes.push(ep);
      if (out) return out(frame);
      const mode = modes[ep - 1];
      const reply = response(frame, mode === "other" ? "other" : "LandsFall");
      if (mode === "stale") reply[reply.length - 17] ^= 1; // Last varint byte before core tag.
      packets.set(ep, mode === "log" ? [[171,173,76,70]] : [reply.slice(0,5),reply.slice(5)]);
      return ok(frame.length);
    },
    async transferIn(ep) {
      const packet = packets.get(ep)?.shift();
      return packet ? incoming(packet) : pending();
    },
  };
  usb.requestDevice = async options => {
    assert.deepEqual(options, { filters: [{vendorId:0x1d50, productId:0x615e}] });
    return device;
  };
  globalThis.window = new EventTarget();
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { usb, serial, userAgent: "Android" } });
  return { device, usb, serial, output: fn => {out = fn;} };
}

test("explicit Android USB only; identify Studio among log + Studio, never touch Web Serial", async () => {
  const { device, serial, output } = mock(["log","studio"]);
  assert.equal(androidUsbAvailable(), true);
  const transport = await connectAndroidUsb();
  assert.equal(navigator.serial, serial);
  assert.deepEqual([...device.claimed], [2,3]);
  output(frame => ok(frame.length));
  await transport.writable.getWriter().write(Uint8Array.of(1,2,3));
  assert.deepEqual(device.writes, [1,2,2]);
  await transport.readable.cancel();
  await transport.close();
  assert.equal(device.closed,1);
  assert.equal(device.claimed.size,0);
  navigator.userAgent = "Windows";
  assert.equal(androidUsbAvailable(),false);
});

test("no fallback for ambiguous, wrong keyboard, stale response, partial claim or missing ACM", async () => {
  for (const modes of [["studio","studio"], ["other"], ["stale"], ["acm"], ["claim"]]) {
    const { device } = mock(modes);
    if (modes[0] === "acm") device.configuration.interfaces[0].alternate.interfaceSubclass = 0;
    if (modes[0] === "claim") device.claimInterface = async id => { if (id) throw Error("busy"); device.claimed.add(id); };
    await assert.rejects(connectAndroidUsb());
    assert.equal(device.closed,1);
    assert.equal(device.claimed.size,0);
  }
});

test("stall, zero, short write and timeout fail once and close", async () => {
  for (const result of [() => ({status:"stall"}), () => ok(0), () => ok(1),pending]) {
    const { device, output } = mock();
    const transport = await connectAndroidUsb();
    output(result);
    await assert.rejects(transport.writable.getWriter().write(Uint8Array.of(3,4)));
    await transport.close();
    assert.deepEqual(device.writes,[1,1]);
    assert.equal(device.closed,1);
  }
});

test("read stall, lost device, pagehide and abort release once", async () => {
  for (const mode of ["stall","lost","hidden","abort"]) {
    const { device, usb } = mock();
    const normal = device.transferIn;
    let reads = 0;
    if (mode === "stall") device.transferIn = async ep =>
      ++reads <= 2 ? normal(ep) : { status: "stall" };
    const transport = await connectAndroidUsb();
    if (mode === "stall") {
      await assert.rejects(transport.readable.getReader().read());
      assert.equal(reads,3);
    } else if (mode === "lost") {
      usb.dispatchEvent(Object.assign(new Event("disconnect"), {device}));
    } else if (mode === "hidden") window.dispatchEvent(new Event("pagehide"));
    else transport.abortController.abort();
    assert.equal(transport.abortController.signal.aborted,true);
    await transport.close();
    assert.equal(device.closed,1);
  }
});

test("cancelled selection, failed probe and late completion never start a fallback", async () => {
  const { device, usb } = mock();
  usb.requestDevice = async () => { throw new DOMException("cancelled","NotFoundError"); };
  await assert.rejects(connectAndroidUsb(), {name:"NotFoundError"});
  assert.equal(device.opened,false);
  const failed = mock();
  let finish;
  failed.output(() => new Promise(resolve => {finish=resolve;}));
  await assert.rejects(connectAndroidUsb());
  finish(ok(3));
  await new Promise(resolve => setTimeout(resolve,10));
  assert.equal(failed.device.closed,1);
  assert.deepEqual(failed.device.writes,[1]);
});
