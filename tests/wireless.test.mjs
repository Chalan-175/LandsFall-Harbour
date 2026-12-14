// node --test tests/wireless.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { build } from "vite";
import { readWirelessPreview } from "../src/wirelessProfile.ts";
import protobuf from "protobufjs/minimal.js";

// Build real protobuf fixtures. Reject every RPC except device info, subsystem
// list, capabilities, BT-only settings reads. No device writes, even on error.
function data(fields) {
  const w = protobuf.Writer.create();
  for (const [key,value] of Object.entries(fields)) {
    const tag = Number(key)*8;
    if (value === "rev") w.uint32(tag+1).fixed32(1).fixed32(0);
    else if (typeof value === "number") w.uint32(tag).uint32(value);
    else w.uint32(tag+2).bytes(data(value));
  }
  return w.finish();
}
const state = (slot, active) => ({2:{1:slot,2:1,3:"rev",4:active,6:1,7:1}});
const denied = {3:{1:10}};
function discovery(hostReply, {name="LandsFall",runtime=3,preview=0,btCount=4}={}) {
  const reads = [];
  const call = async request => {
    if (request.core) {
      assert.deepEqual(request,{core:{getDeviceInfo:true}});
      return {core:{getDeviceInfo:{name}}};
    }
    if (request.custom.listCustomSubsystems) {
      assert.deepEqual(request,{custom:{listCustomSubsystems:{}}});
      return {custom:{listCustomSubsystems:{subsystems:[
        {identifier:"landsfall__host_profiles",index:7},
        {identifier:"landsfall__trackpad",index:8},
      ]}}};
    }
    const {subsystemIndex:index,payload} = request.custom.call;
    const wrap = fields => ({custom:{call:{payload:data(fields)}}});
    assert.ok(index===7 || index===8);
    if (payload[0]===10) {
      assert.deepEqual([...payload],[10,0]);
      const range={1:10,2:300};
      return index===7 ? wrap({1:{1:1,2:4,3:0}}) : wrap({2:{
        1:4,2:1,4:2,5:range,6:range,7:range,8:range,9:range,
        10:range,11:range,12:range,20:range,21:btCount,
      }});
    }
    const id=payload.at(-1);
    assert.deepEqual([...payload],index===7?[18,0,56,id]:[18,2,10,0,56,id]);
    assert.ok(id>0 && id<=4);
    reads.push([index,id]);
    if (index===7) return wrap(hostReply(id));
    const values={1:2,2:120,3:130};
    return wrap({3:{1:values,2:values,4:"rev",12:{},13:{},14:1,15:id,16:runtime,17:values,18:preview}});
  };
  return {call,reads};
}
test("read only the active BT slot; no USB, save or auto-apply commands",async()=>{
  const {call,reads}=discovery(id=>id===3?state(3,3):denied);
  assert.deepEqual(await readWirelessPreview(call),{slot:3,baseLayer:1,cursor:120,scroll:130});
  assert.deepEqual(reads,[[7,1],[7,2],[7,3],[8,3]]);
});
test("fail closed on stale, wrong-device, wrong count, absent or unavailable slots",async()=>{
  for(const reply of [()=>state(1,0),()=>state(2,2),()=>denied,()=>({3:{1:3}})]){
    const {call,reads}=discovery(reply);
    await assert.rejects(readWirelessPreview(call));
    assert.ok(reads.every(([index,id])=>index===7&&id>0));
  }
  for (const options of [{name:"Other"},{runtime:2},{runtime:0},{preview:1},{btCount:5}]) {
    const {call}=discovery(id=>id===3?state(3,3):denied,options);
    await assert.rejects(readWirelessPreview(call));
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
