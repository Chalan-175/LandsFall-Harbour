// node --test tests/wireless.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "vite";
import { activeWirelessProfile } from "../src/wirelessProfile.ts";

function discovery(reply) {
  const reads = [];
  const call = async ({ custom }) => {
    if (custom.listCustomSubsystems) {
      return { custom: { listCustomSubsystems: { subsystems: [{identifier: "landsfall__host_profiles", index: 7}] } } };
    }
    assert.equal(custom.call.subsystemIndex, 7);
    const data = custom.call.payload;
    const wrap = bytes => ({ custom: { call: { payload: Uint8Array.from(bytes) } } });
    if (data[0] === 10) return wrap([10,6,8,1,16,4,24,0]);
    const id = data[3];
    assert.deepEqual([...data], [18,0,56,id]);
    assert.ok(id > 0 && id <= 4);
    reads.push(id);
    return wrap(reply(id));
  };
  return {call, reads};
}
const denied = [26,2,8,10];
const state = (id, active) => [18,13,8,id,25,1,0,0,0,0,0,0,0,32,active];
test("wireless discovery only reads BT settings, stopping at the active slot", async () => {
  const {call, reads} = discovery(id => id === 3 ? state(3,3) : denied);
  assert.equal(await activeWirelessProfile(call),3);
  assert.deepEqual(reads,[1,2,3]);
});
test("no USB fallback on mismatched, unsupported or unavailable slots", async () => {
  for (const reply of [() => state(1,0), () => state(2,2), () => denied, () => [26,2,8,3]]) {
    const {call, reads} = discovery(reply);
    await assert.rejects(activeWirelessProfile(call));
    assert.equal(reads.includes(0), false);
  }
});

async function adapter(dev) {
  const builds = await build({
    configFile:false,logLevel:"silent",publicDir:false,
    define: { "import.meta.env.DEV": JSON.stringify(dev), "import.meta.env.VITE_EXPERIMENTAL_BLE": '"1"' },
    build:{lib:{entry:"src/wirelessTransport.ts",formats:["es"]},write:false},
  });
  return import("data:text/javascript;base64,"+Buffer.from(builds[0].output[0].code).toString("base64"));
}

function mock(failure) {
  globalThis.window = new EventTarget();
  let closed=0, prompts=0;
  const chunks = [];
  const step = name => { if (name === failure) throw Error(name); };
  const channel = Object.assign(new EventTarget(), {
    properties: {writeWithoutResponse:false},
    async stopNotifications() {step("stop");},
    async startNotifications() {step("start");},
    async writeValueWithResponse(chunk) {chunks.push(chunk.length);step("write");},
  });
  const device = Object.assign(new EventTarget(), {
    gatt: {
      connected:false,
      async connect() {step("connect");this.connected=true;},
      async getPrimaryService() {
        step("service");
        return {async getCharacteristic() {step("characteristic");return channel;}};
      },
      disconnect() {this.connected=false;closed++;},
    },
  });
  const bluetooth = {async requestDevice(options) {
    prompts++;
    assert.deepEqual(options.filters,[{services:["00000000-0196-6107-c967-c5cfb1c2482a"]}]);
    if(failure==="cancel")throw new DOMException("cancelled","NotFoundError");
    return device;
  }};
  Object.defineProperty(navigator,"bluetooth",{value:bluetooth,configurable:true});
  return {device,channel,chunks,get closed(){return closed;},get prompts(){return prompts;}};
}
test("even with the test flag, production never opens a chooser", async () => {
  const {wirelessEnabled,connectWireless}=await adapter(false);
  const m=mock();
  assert.equal(wirelessEnabled,false);
  await assert.rejects(connectWireless());
  assert.equal(m.prompts,0);
});
test("all acquisition failures release GATT and cancel never connects", async () => {
  const {wirelessEnabled,connectWireless}=await adapter(true);
  assert.equal(wirelessEnabled,true);
  for(const stage of ["cancel","connect","service","characteristic","stop","start"]){
    const m=mock(stage);
    await assert.rejects(connectWireless());
    assert.equal(m.device.gatt.connected,false);
    assert.equal(m.closed,stage==="cancel"?0:1);
  }
});
test("chunk writes, notification slice, lost link, pagehide and writer failure",async()=>{
  const {connectWireless}=await adapter(true);
  for(const stage of ["pagehide","loss","write","abort"]){
    const m=mock(stage);
    const transport=await connectWireless();
    m.channel.value=new DataView(Uint8Array.from([10,20,30,40]).buffer,1,2);
    m.channel.dispatchEvent(new Event("characteristicvaluechanged"));
    assert.deepEqual([...(await transport.readable.getReader().read()).value],[20,30]);
    const sent=transport.writable.getWriter().write(new Uint8Array(45));
    if(stage==="write"){
      await assert.rejects(sent);
      assert.deepEqual(m.chunks,[20]);
    }else{
      await sent;
      assert.deepEqual(m.chunks,[20,20,5]);
      if(stage==="pagehide")window.dispatchEvent(new Event("pagehide"));
      else if(stage==="abort")transport.abortController.abort();
      else m.device.dispatchEvent(new Event("gattserverdisconnected"));
    }
    assert.equal(transport.abortController.signal.aborted,true);
    await transport.close();
    assert.equal(m.closed,1);
  }
});
