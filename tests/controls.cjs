// Run with node tests/controls.cjs. No GPU, npm modules or network required.
// The integration smoke test covers full startup. Here we isolate the physics,
// input and persistence paths to make camera and contact tests deterministic.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../game.js'), 'utf8');
const init = source.search(/\blet\s+existed\s*=\s*load\s*\(/);
const controls = source.search(/\bfunction\s+ray\s*\(\s*\)\s*\{/);
assert(init > 0 && controls > init, 'Expected world initialization before renderer and input');
const fixtures = `
let existed=true;function burst(){} const fragments=[];
let viewY=0, walkAmount=0, walkTime=0, swing=0;
const rebuilds=[];
function rebuild(...xyz){rebuilds.push(xyz);}
function countFrame(){}
function frameBudget(){return true;}
function render(){}
globalThis.state={
  get player(){return p;},
  get mode(){return mode;},
  get held(){return held;},
  get look(){return look;},
  get joy(){return joy;},
  get inv(){return inv;},
  get, intersects, set, ray, rebuilds,
  testWorld(){
    data.fill(0);
    for(let z=0;z<W;z++)for(let x=0;x<W;x++)set(x,0,z,8);
    p={x:22.5,y:1,z:22.5,yaw:0,pitch:0,vy:0,ground:true,health:100,food:100};
    viewY=p.y+EYE;
    inv={1:0,2:0,3:20,4:8,5:0,6:0,7:3,8:0};
    edits={};
    selected=2;
    rebuilds.length=0;
    show('play');
  }
};
`;

let now=0, frame;
const events={}, elements={}, store=new Map();
function makeElement(){
  return {
    textContent:'', style:{}, value:'', children:[],
    classList:{add(){},remove(){},toggle(){}},
    getContext(){return {};}, clientWidth:844, clientHeight:390,
    setAttribute(){}, replaceChildren(){this.children=[];},
    append(node){this.children.push(node);},
    setPointerCapture(){},
    getBoundingClientRect(){return {left:10,top:200,width:100,height:100};}
  };
}
function $(id){return elements[id]??=makeElement();}
function listen(key,fn){events[key]=fn;}
const context={
  console, window:{addEventListener:listen},
  document:{hidden:false,addEventListener:listen,getElementById:$,createElement:makeElement},
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
  setTimeout(){}, clearTimeout(){},
  requestAnimationFrame(fn){frame=fn;},
  performance:{now:()=>now}
};
vm.runInNewContext(source.slice(0,init)+fixtures+source.slice(controls),context);
const state=context.state;
const player=()=>state.player;
function down(id,x,y,ptr=1){
  $(id).onpointerdown({pointerId:ptr,pointerType:'touch',clientX:x,clientY:y});
}
function move(id,x,y,ptr=1){
  $(id).onpointermove({pointerId:ptr,pointerType:'touch',clientX:x,clientY:y});
}
function up(id,ptr=1){$(id).onpointerup({pointerId:ptr});}
function press(id,ptr=1){
  down(id,0,0,ptr);
  up(id,ptr);
  $(id).onclick({detail:1,pointerType:'touch'});
}
function advance(ms,step=16){
  for(let elapsed=0;elapsed<ms;){
    const delta=Math.min(step,ms-elapsed);
    now+=delta;
    frame(now);
    elapsed+=delta;
  }
}
function key(key,pressed=true){events[pressed?'keydown':'keyup']({key,preventDefault(){}});}
function rowOfStone(){for(let z=21;z>=16;z--)state.set(22,2,z,3);}
function reset(){state.testWorld();advance(50);}

// Dead zone and full walking speed. Camera and jump use independent pointers.
reset();
assert.equal(player().y,1);
assert.equal(player().ground,true);
down('joystick',62,249);
advance(200);
assert.equal(player().z,22.5,'no drift near neutral');
move('joystick',60,221);
advance(1000);
assert(player().z>17.5&&player().z<18.5,'analog movement');
up('joystick');
reset();
down('joystick',60,215);
down('view',490,205,2);
move('view',535,190,2);
move('joystick',60,215,2);
advance(1000);
assert(player().yaw>0&&player().pitch>0&&player().x>22.5&&player().z<18,'look + movement');
press('jump',3);
advance(120);
assert(player().y>1.5,'jump');
const oldSpeed=player().vy;
press('jump',3);
advance(16);
assert(player().vy<oldSpeed,'no second jump');
advance(1000);
assert.equal(player().y,1);
up('joystick');
up('view',2);

// Actions fire once per tap. Holding allows drag-to-aim without an extra release action.
reset();
rowOfStone();
press('mine');
assert.equal(state.inv[3],21,'single tap');
assert.equal(state.rebuilds[0].join(','),'22,2,21','renderer gets exact edit coordinates');
down('mine',100,70);
advance(421);
assert.equal(state.inv[3],23,'held');
advance(300);
assert.equal(state.inv[3],24);
move('mine',120,90);
assert(player().yaw>0&&player().pitch<0);
up('mine');
$('mine').onclick({detail:1,pointerType:'touch'});
advance(1000);
assert.equal(state.inv[3],24,'release does not mine again');
reset();
rowOfStone();
press('mine');
press('place');
assert.equal(state.rebuilds.length,2);
assert.equal(state.rebuilds[1].join(','),'22,2,21','placement updates the right chunk');
assert.equal(state.inv[3],20);

// App suspension cancels active touches, pauses and persists changes.
reset();
rowOfStone();
down('mine',100,100);
assert(state.held);
$('place').onlostpointercapture({pointerId:8});
assert(state.held,'unrelated capture loss must not interrupt a held action');
context.document.hidden=true;
events.visibilitychange();
assert.equal(state.mode,'menu');
assert(!state.held);
advance(500);
assert.equal(state.inv[3],21);
context.document.hidden=false;
events.visibilitychange();
$('start').onclick();
advance(500);
assert.equal(state.inv[3],21);
assert.equal(JSON.parse(store.get('riftbound.world.v1')).inv[3],21);
reset();
rowOfStone();
down('mine',500,230,1);
down('joystick',60,210,2);
events.blur();
advance(1000);
assert.equal(state.mode,'menu');
assert(!state.held&&!state.look&&state.joy.id===null);
assert.equal(state.inv[3],21);

// Step up one block only when there is headroom, slide along walls, stop fast falls.
reset();
state.set(22,1,21,3);
key('w');
advance(170);
assert.equal(player().y,2,'auto step');
assert.equal(player().ground,true);
key('w',false);
reset();
state.set(22,1,21,3);
state.set(22,3,22,3);
key('w');
advance(700);
assert.equal(player().y,1,'no head clipping');
assert(player().z>=22.27,'stop at wall');
key('w',false);
press('jump');
advance(100);
assert(player().y<=1.27,'low ceiling');
advance(1000);
assert(player().ground);
reset();
for(let x=1;x<63;x++)for(let y=1;y<=4;y++)state.set(x,y,21,3);
key('w');
key('d');
advance(900,97);
assert(player().z>=22.27&&player().x>24,'wall sliding');
assert(!state.intersects(player().x,player().y,player().z));
key('w',false);
key('d',false);
reset();
player().y=25;
player().vy=-32;
advance(1200,95);
assert.equal(player().y,1);
assert(player().health<100&&player().health>0,'fall damage');

// Placement must share a face with the selected block, never overlap the player.
reset();
player().yaw=Math.PI/4;
state.set(23,2,21,3);
const hit=state.ray();
assert(hit&&hit.prev);
assert.equal(hit.q.reduce((sum,v,i)=>sum+Math.abs(v-hit.prev[i]),0),1,'face adjacent on corner');
assert.equal(state.get(...hit.prev),0);
reset();
state.set(22,2,16,3);
assert.equal(state.ray()?.id,3);
state.set(22,2,16,0);
state.set(22,2,15,3);
assert.equal(state.ray(),null,'outside reach');
reset();
state.set(22,2,21,3);
press('place');
assert.equal(state.inv[3],20,'cannot place inside player');
assert.equal(state.get(22,2,22),0);

// Deterministic stress run at irregular frame intervals.
for(let sample=0;sample<12;sample++){
  reset();
  let rng=sample+7;
  function rand(){rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296;}
  for(let x=12;x<33;x++)for(let z=12;z<33;z++){
    if(x===22&&z===22)continue;
    for(let y=1;y<7;y++)if(rand()<.13)state.set(x,y,z,3);
  }
  key('w');
  for(let i=0;i<300;i++){
    if(rand()<.12)player().yaw=rand()*6.28;
    if(rand()<.1)press('jump');
    advance(8+Math.floor(rand()*95),100);
    const {x,y,z}=player();
    assert(!state.intersects(x,y,z),'collision at '+[x,y,z]);
  }
}
console.log('PASS controls, tap/hold/drag, save, suspend, ceiling, step, slide, fall, DDA, 3600 motion samples');
