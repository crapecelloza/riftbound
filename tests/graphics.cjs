// Exercise the real world builder and WebGL buffer boundaries without a graphics driver.
// Run with node tests/graphics.cjs. Rasterization and device frame rate need separate tests.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'game.js'),'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'),'utf8');
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]);
assert.equal(new Set(ids).size,ids.length);
for (const match of source.matchAll(/\$\('([^']+)'\)/g)) assert(ids.includes(match[1]),match[1]);

const saves = new Map(), mainKey='riftbound.world.v1', valleyKey='riftbound.world.valley.v1';
function boot(query, useVao){
  const events={},elements={},uploads=new Map();
  let time=0,frame,buffer,draws=0,active={},defaultLayout=active;
  const gl=new Proxy({
    createBuffer(){return {};},
    getAttribLocation(p,n){return n;},
    getShaderParameter(){return true;},getProgramParameter(){return true;},
    getExtension(){return useVao?{
      createVertexArrayOES:()=>({}),
      bindVertexArrayOES(obj){active=obj||defaultLayout;}
    }:null;},
    bindBuffer(t,b){buffer=b;},
    bufferData(t,array){
      assert(!array.some(value=>!Number.isFinite(value)),'nonfinite vertex found');
      uploads.set(buffer,array.slice());
    },
    vertexAttribPointer(name,size,type,normalized,stride,offset){active[name]={buffer,size,stride:stride||size*4,offset};},
    disableVertexAttribArray(name){delete active[name];},
    drawArrays(mode,start,count){
      assert(count>0 && Number.isInteger(count));
      assert(active.aPos);
      for(const a of Object.values(active)){
        const end=(start+count-1)*a.stride+a.offset+a.size*4;
        assert(end<=uploads.get(a.buffer).byteLength,'vertex buffer bounds');
      }
      draws++;
    }
  },{get:(o,k)=>k in o?o[k]:()=>{}});
  function element(){return {
    style:{},textContent:'',getContext(){return gl;},classList:{add(){},remove(){},toggle(){}},
    setAttribute(){},addEventListener(k,f){events[k]=f;},replaceChildren(){},append(){},
    clientWidth:844,clientHeight:390
  };}
  const $=id=>elements[id]??=element();
  const context={
    document:{getElementById:$,createElement:element,addEventListener(k,f){events[k]=f;}},
    window:{location:{search:query},addEventListener(k,f){events[k]=f;}},
    localStorage:{getItem:k=>saves.get(k)??null,setItem:(k,v)=>saves.set(k,v)},
    devicePixelRatio:3,performance:{now:()=>time},requestAnimationFrame:f=>{frame=f;},
    setTimeout(){},clearTimeout(){}
  };
  const expose=source.replace('(() => {','return (() => {').replace(/\}\)\(\);\s*$/,`
    return {get, set, rebuild, chunks, height, data, reset, get player(){return p}};
  })();`);
  const game=new Function(...Object.keys(context),expose)(...Object.values(context));
  function step(ms,n=1){while(n--){time+=ms;frame(time);}}
  return {game,$,uploads,step,events,get draws(){return draws;}};
}
const oldWorld=JSON.stringify({
  seed:481516,edits:{'5124':0,'71688':3},inv:{1:28,3:46,4:7,6:2},selected:4,
  p:{x:32.5,y:8.03,z:45.5,yaw:0,pitch:-.42,food:85,health:69}
});
saves.set(mainKey,oldWorld);
const app=boot('?world=valley',true);
const {game,$,step,uploads}=app;
assert.equal($('biome').textContent,'Долина разлома');
step(17);
$('showFps').onchange({target:{checked:true}});
$('start').onclick();
step(16,90);
assert(app.draws>0);
assert.match($('fps').textContent,/^\d+ FPS$/);
const initialWidth=$('view').width;
step(44,150);
assert($('view').width<initialWidth,'reduce internal resolution during slow frames');
step(16,420);
assert.equal($('view').width,initialWidth);
$('view').clientWidth=667;$('view').clientHeight=320;
app.events.resize();
step(16);
assert(Math.abs($('view').width/$('view').height-667/320)<.01);
game.player.pitch=-.9;
step(16);
$('mine').onclick();
step(16,36);
$('place').onclick();
step(16);
$('pause').onclick();
assert.equal(saves.get(mainKey),oldWorld);
assert.equal(JSON.parse(saves.get(valleyKey)).landscape,3);
const savedValley=saves.get(valleyKey);
const legacy=boot('',false);
legacy.$('start').onclick();
legacy.step(17,2);
assert.equal(legacy.game.height(32,30),9);
legacy.$('pause').onclick();
const restored=JSON.parse(saves.get(mainKey));
assert.equal(restored.landscape,2);
assert.equal(restored.inv[1],28);
assert.equal(restored.inv[3],46);
assert.equal(restored.selected,4);
assert.deepEqual(restored.edits,JSON.parse(oldWorld).edits);
assert.equal(savedValley,saves.get(valleyKey));

function verifyRegion(x,y,z){
  const before=new Map(uploads);
  game.set(x,y,z,0,true);
  game.rebuild(x,y,z);
  const local=new Map(uploads);
  const updated=game.chunks.filter(c=>local.get(c.terrain)!==before.get(c.terrain));
  assert(updated.length>0&&updated.length<game.chunks.length/2);
  game.rebuild();
  for(const c of game.chunks)for(const k of ['terrain','detail']){
    assert.deepEqual(uploads.get(c[k]),local.get(c[k]),'stale mesh at '+[c.x,c.z,k]);
  }
}
verifyRegion(30,game.height(32,30)+3,30);
for(const [x,z] of [[0,0],[63,63],[8,56],[17,39],[39,38],[16,8],[32,32],[44,46],[31,31],[63,0]]){
  verifyRegion(x,game.height(x,z),z);
}
console.log('PASS geometry, VAO and fallback, frame adaptation, resize, legacy save isolation, local edits vs full rebuild');
