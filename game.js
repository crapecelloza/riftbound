'use strict';

(() => {
  const $ = id => document.getElementById(id),
    canvas = $('view'),
    gl = canvas.getContext('webgl', {
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance'
    });
  if (!gl) {
    $('error').textContent = 'Для запуска нужен браузер с поддержкой WebGL.';
    $('error').classList.remove('hidden');
    return;
  }
  // The valley has its own persistent slot so existing builds can be explored safely.
  const valley = typeof window.location?.search === 'string' &&
    new URLSearchParams(window.location.search).get('world') === 'valley';
  if (valley) {
    $('biome').textContent = 'Долина разлома';
    $('slotLink').textContent = 'К основному миру';
    $('slotLink').href = './';
    $('tagline').textContent = 'Долина разлома';
    $('confirmTitle').textContent = 'Заменить мир в долине?';
    $('confirmHelp').textContent = 'Постройки в долине будут удалены. Основной мир сохранится.';
  }
  const W = 64,
    H = 25,
    SAVE = valley ? 'riftbound.world.valley.v1' : 'riftbound.world.v1',
    CFG = 'riftbound.settings.v1';
  const types = [null, {
    name: 'Дёрн',
    color: [.34, .57, .45],
    hex: '#589175'
  }, {
    name: 'Грунт',
    color: [.42, .34, .30],
    hex: '#6b574d'
  }, {
    name: 'Камень',
    color: [.45, .49, .53],
    hex: '#747d87'
  }, {
    name: 'Древесина',
    color: [.49, .33, .23],
    hex: '#80563b'
  }, {
    name: 'Листва',
    color: [.22, .43, .38],
    hex: '#386e61'
  }, {
    name: 'Кристалл',
    color: [.75, .39, .94],
    hex: '#b867ed'
  }, {
    name: 'Ягоды',
    color: [.95, .36, .48],
    hex: '#f05c7a'
  }, {
    name: 'Сланец',
    color: [.28, .29, .40],
    hex: '#4b4c66'
  }];
  const hot = [1, 2, 3, 4, 6, 8],
    EYE = 1.57,
    R = .27,
    BODY = 1.73;
  let data = new Uint8Array(W * W * H),
    seed = 1,
    edits = {},
    inv = {},
    selected = 2,
    p = {
      x: 32.5,
      y: 12,
      z: 45.5,
      yaw: 0,
      pitch: -.05,
      vy: 0,
      ground: false,
      health: 100,
      food: 100
    },
    mode = 'menu',
    target = null;
  let settings = {
    sense: 100,
    quality: 1,
    showFps: false
  };
  try {
    settings = {
      ...settings,
      ...JSON.parse(localStorage.getItem(CFG) || '{}')
    };
  } catch {}
  settings.sense = Math.max(50, Math.min(180, Number(settings.sense) || 100));
  settings.quality = [.7, 1, 1.5].includes(Number(settings.quality)) ? Number(settings.quality) : 1;
  $('sensitivity').value = settings.sense;
  $('sensValue').textContent = settings.sense + '%';
  $('quality').value = settings.quality;
  settings.showFps = settings.showFps === true;
  $('showFps').checked = settings.showFps;
  $('showFps').onchange = e => {
    settings.showFps = e.target.checked;
    saveCfg();
  };
  const idx = (x, y, z) => (y * W + z) * W + x,
    within = (x, y, z) => x >= 0 && x < W && z >= 0 && z < W && y >= 0 && y < H;
  function get(x, y, z) {
    if (y < 0) return 8;
    return within(x, y, z) ? data[idx(x, y, z)] : 0;
  }
  function set(x, y, z, id, record = false) {
    if (!within(x, y, z)) return;
    let i = idx(x, y, z);
    data[i] = id;
    if (record) edits[i] = id;
  }
  function rand(x, z, n = 0) {
    let a = Math.imul(x + seed + 101, 374761393) ^ Math.imul(z - 13, 668265263) ^ Math.imul(n + 17, 1274126177);
    a = Math.imul(a ^ a >>> 13, 1274126177);
    return ((a ^ a >>> 16) >>> 0) / 4294967296;
  }
  function noise(x, z, scale, n) {
    let X = x / scale,
      Z = z / scale,
      i = Math.floor(X),
      j = Math.floor(Z),
      a = X - i,
      b = Z - j;
    a = a * a * (3 - 2 * a);
    b = b * b * (3 - 2 * b);
    return (rand(i, j, n) * (1 - a) + rand(i + 1, j, n) * a) * (1 - b) + (rand(i, j + 1, n) * (1 - a) + rand(i + 1, j + 1, n) * a) * b;
  }
  const crowns = new Uint16Array(data.length),
    trees = new Uint8Array(data.length),
    forest = [];
  let landscape = 3;
  function height(x, z) {
    const original = 4 + noise(x, z, 15, 2) * 5 + noise(x, z, 5, 4) * 2 + Math.max(0, 1 - Math.hypot(x - 13, z - 16) / 15) * 5;
    if (landscape === 2) return Math.floor(original);
    const a = Math.hypot(x - 32, (z - 36) * .76);
    const valley = Math.max(0, Math.min(1, (a - 8) / 15));
    const plateau = Math.max(0, 1 - Math.abs(x - 32) / 11) * Math.max(0, Math.min(1, (39 - z) / 10));
    const hills = valley * (noise(x, z, 11, 45) * 7.5 + noise(x, z, 6, 56) * 3.1 - 1);
    const path = 7.6 + plateau * 1.37 + .49 * (noise(x, z, 4, 43) - .5);
    return Math.min(16, Math.floor(original * valley + path * (1 - valley) + hills));
  }
  function tree(x, y, z) {
    const h = 3 + Math.floor(rand(x, z, 8) * 2);
    forest.push({
      x,
      z,
      base: y + h - 1,
      height: rand(x, z, 249),
      copper: rand(x, z, 313) > .84
    });
    for (let n = 0; n < h; n++) {
      set(x, y + n, z, 4);
      trees[idx(x, y + n, z)] = 1;
    }
    for (let dy = 0; dy < 3; dy++) {
      const d = dy === 2 ? 1 : 2;
      for (let dx = -d; dx <= d; dx++) for (let dz = -d; dz <= d; dz++) {
        const xx = x + dx,
          yy = y + h - 1 + dy,
          zz = z + dz;
        if (Math.abs(dx) + Math.abs(dz) <= d + 1 && !get(xx, yy, zz)) {
          set(xx, yy, zz, 5);
          crowns[idx(xx, yy, zz)] = forest.length;
        }
      }
    }
  }
  function generate(s) {
    seed = s;
    data.fill(0);
    crowns.fill(0);
    trees.fill(0);
    forest.length = 0;
    for (let x = 0; x < W; x++) for (let z = 0; z < W; z++) {
      const h = height(x, z);
      for (let y = 0; y <= h; y++) set(x, y, z, y === 0 ? 8 : y === h ? 1 : y >= h - 2 ? 2 : rand(x, z, y) > .9 ? 8 : 3);
    }
    for (let x = 3; x < W - 3; x++) for (let z = 3; z < W - 3; z++) {
      if (Math.hypot(x - 32, z - 42) < 8 || Math.hypot(x - 34, z - 28) < 6) continue;
      let r = rand(x, z, 18),
        h = height(x, z) + 1;
      if (r > .981) tree(x, h, z);else if (r < .012) {
        set(x, h, z, 6);
        if (rand(x, z, 21) > .5) set(x + 1, h, z, 6);
      } else if (r > .94 && r < .954) set(x, h, z, 7);
    }
    if (landscape === 3) {
      for (const [x, z] of [[26, 39], [39, 38], [42, 42], [22, 40], [25, 32], [41, 29]]) {
        const y = height(x, z) + 1;
        if (!get(x, y, z)) tree(x, y, z);
      }
      for (const [x, z] of [[28, 41], [36, 39], [35, 43], [30, 36], [37, 35], [27, 42]]) {
        const y = height(x, z) + 1;
        if (!get(x, y, z)) set(x, y, z, 6);
      }
    }
    // a visible ancient stone ring, built from original slate and crystals
    let cx = 32,
      cz = 30,
      cy = height(cx, cz) + 1;
    for (let x = cx - 3; x <= cx + 3; x++) for (let z = cz - 2; z <= cz + 2; z++) {
      for (let y = cy; y < cy + 7; y++) set(x, y, z, 0);
      for (let y = height(x, z); y < cy; y++) set(x, y, z, 8);
    }
    for (let d = -2; d <= 2; d++) set(cx + d, cy, cz, 8);
    for (let y = 1; y <= 4; y++) {
      set(cx - 2, cy + y, cz, 8);
      set(cx + 2, cy + y, cz, 8);
    }
    set(cx - 1, cy + 4, cz, 6);
    set(cx + 1, cy + 4, cz, 6);
    set(cx, cy + 5, cz, 8);
    set(cx, cy + 4, cz, 6);
    for (let x of [cx - 3, cx + 3]) set(x, cy, cz + 1, 6);
  }
  function surface(x, z) {
    for (let y = H - 1; y >= 0; y--) if (solid(get(x, y, z))) return y + 1;
    return 1;
  }
  function solid(id) {
    return id !== 0 && id !== 6 && id !== 7;
  }
  function intersects(x, y, z) {
    for (let xx = Math.floor(x - R); xx <= Math.floor(x + R); xx++) for (let yy = Math.floor(y + .005); yy <= Math.floor(y + BODY - .005); yy++) for (let zz = Math.floor(z - R); zz <= Math.floor(z + R); zz++) {
      if (xx < 0 || zz < 0 || xx >= W || zz >= W || solid(get(xx, yy, zz))) return true;
    }
    return false;
  }
  function reset(s, version = 3) {
    landscape = version;
    generate(s);
    edits = {};
    inv = {
      1: 0,
      2: 0,
      3: 8,
      4: 8,
      5: 0,
      6: 0,
      7: 3,
      8: 0
    };
    selected = 2;
    p = {
      x: 32.5,
      y: surface(32, 45) + .03,
      z: 45.5,
      yaw: 0,
      pitch: -.04,
      vy: 0,
      ground: false,
      health: 100,
      food: 100
    };
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(SAVE));
      if (!d || !Number.isInteger(d.seed)) return false;
      reset(d.seed, d.landscape === 3 ? 3 : 2);
      if (d.edits && typeof d.edits === 'object') for (const [k, v] of Object.entries(d.edits)) {
        const i = Number(k);
        if (i >= 0 && i < data.length && Number.isInteger(i) && Number.isInteger(v) && v >= 0 && v <= 8) {
          data[i] = v;
          edits[i] = v;
        }
      }
      for (let i = 1; i <= 8; i++) if (Number.isFinite(d.inv?.[i])) inv[i] = Math.max(0, Math.floor(d.inv[i]));
      if (d.p && ['x', 'y', 'z', 'yaw', 'pitch', 'health', 'food'].every(k => Number.isFinite(d.p[k]))) Object.assign(p, d.p, {
        vy: 0,
        ground: false
      });
      if (p.x < R || p.x >= W - R || p.z < R || p.z >= W - R || p.y < 0 || p.y > H + 10 || intersects(p.x, p.y, p.z)) {
        p.x = 32.5;
        p.z = 45.5;
        p.y = surface(32, 45) + .03;
      }
      selected = Math.max(0, Math.min(hot.length - 1, Math.trunc(Number(d.selected) || 0)));
      return true;
    } catch {
      return false;
    }
  }
  function save() {
    try {
      localStorage.setItem(SAVE, JSON.stringify({
        seed,
        landscape,
        edits,
        inv,
        p: {
          ...p,
          vy: 0
        },
        selected
      }));
      return true;
    } catch {
      return false;
    }
  }
  let contextLost = false;
  let existed = load();
  if (!existed) reset(481516);
  if (!valley && !existed && !localStorageAvailable('riftbound.world.valley.v1')) {
    $('slotLink').classList.add('hidden');
  }
  function localStorageAvailable(key) {
    try { return localStorage.getItem(key) !== null; }
    catch { return false; }
  }
  $('start').textContent = existed ? 'Продолжить' : 'Начать игру';
  // The sky and ground share a low sun direction, fog tint and a repeating noise map.
  const precision = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;
  const vertex = precision + `
attribute vec3 aPos;
attribute vec3 aColor;
attribute vec2 aUV;
attribute float aMat;
uniform mat4 uVP;
uniform float uTime;
varying vec3 vColor;
varying vec3 vPos;
varying vec2 vUV;
varying float vMat;
void main(){
  vec3 q = aPos;
  if (aMat == 16.) {
    q.x += .048 * aUV.y * sin(aPos.x*1.28+aPos.z*1.55+uTime*2.7);
  }
  vColor=aColor;
  vPos=q;
  vUV=aUV;
  vMat=aMat;
  gl_Position=uVP*vec4(q,1.);
}`;
  const frag = precision + `
uniform vec3 uEye;
uniform vec3 uFog;
uniform sampler2D uAtlas;
uniform sampler2D uNoise;
uniform float uTime;
uniform float uModel;
varying vec3 vColor;
varying vec3 vPos;
varying vec2 vUV;
varying float vMat;
vec3 portal(vec2 uv) {
  vec2 p = uv*2.-1.;
  float t = uTime*.2;
  float r = length(p);
  float arc = atan(p.y,p.x+.00001);
  float whirl = arc + 4.*r - t*3.;
  vec2 st = vec2(cos(whirl),sin(whirl))*r;
  float n = texture2D(uNoise,st*.83+vec2(t*.06,-t*.04)).r;
  float streak = abs(p.x + sin(p.y*10.+t*3.)*.06 + n*.12-.06);
  float edge = abs(r-.85+.06*sin(whirl*5.+t));
  vec3 c = mix(vec3(.045,.03,.19),vec3(.39,.093,.88),n*.8+r*.48);
  c += vec3(.45,.24,.63)*pow(.5+.5*cos(whirl*3.+n*9.),5.)*.9;
  c += vec3(.9,.65,.95)*exp(-edge*24.);
  c += vec3(.64,.94,1.)*exp(-streak*14.)*(1.-r);
  return c;
}
void main() {
  float mat = floor(vMat+.5);
  vec2 uv=clamp(vUV,.002,.998);
  float tile=mat==16. || mat==19.?1.:min(mat,15.);
  vec3 base=texture2D(uAtlas,vec2((tile*64.+1.5+uv.x*61.)/1024.,(1.5+uv.y*61.)/64.)).rgb;
  vec3 c=base*vColor;
  if(mat==19.){
    vec2 g = vPos.xz;
    float trail = abs(g.x-32.5-1.6*sin((g.y-30.5)*.43));
    float grit=texture2D(uNoise,g*.19).r;
    float loam=(1.-smoothstep(.59,1.52,trail+.8*(grit-.5)))*smoothstep(29.,31.,g.y)*(1.-smoothstep(49.,52.,g.y));
    vec3 soil=texture2D(uAtlas,vec2((129.5+uv.x*61.)/1024.,(1.5+uv.y*61.)/64.)).rgb;
    c=mix(c,soil*vColor*vec3(1.10,1.04,1.02),loam);
  }
  if(mat==6.) {
    if(uModel<.5)c*=vec3(.82,.83,.97)*(.6+.58*uv.y);
    c+=vec3(.12,.043,.19)*(.92+.10*sin(vPos.y*3.+uTime*1.3));
  }
  if(mat==10.) c=portal(vUV);
  if(mat==17. || mat==18.) c=vColor;
  if(uModel<.5 && mat!=18.){
    vec3 dp=vPos-uEye;
    float d2=dot(dp,dp);
    float fog=1.-exp(-d2*.00085);
    float warm=max(0.,dot(normalize(dp),vec3(-.32,.314,-.895)));
    vec3 haze=mix(uFog,vec3(1.,.687,.479),warm*warm*warm*warm);
    haze=mix(haze,vec3(.39,.372,.61),smoothstep(12.,32.,vPos.y)*.65);
    c=mix(c,haze,min(.94,fog)*.87);
    c+=vec3(.18,.075,.016)*warm*warm*warm*warm*warm*warm*min(1.,d2*.004);
    c=c*vec3(1.04,1.02,1.03)-vec3(.025,.022,.005);
  
  }
  gl_FragColor=vec4(c,1.);
}`;
  const skyV = `
attribute vec2 aPos;
varying vec2 vUV;
void main(){vUV=aPos;gl_Position=vec4(aPos,1.,1.);}
`;
  const skyF = precision + `
varying vec2 vUV;
uniform vec3 uRight,uUp,uForward;
uniform float uAspect,uTime;
uniform sampler2D uNoise;
void main(){
  vec3 d=normalize(uForward+(uRight*vUV.x*uAspect+uUp*vUV.y)*.57735027);
  float h=max(d.y,0.);
  vec3 sun=normalize(vec3(-.32,.314,-.895));
  float a=max(dot(d,sun),0.);
  vec3 atmosphere=mix(vec3(.98,.625,.495),vec3(.419,.348,.625),smoothstep(.0,.54,h));
  vec3 c=mix(atmosphere,vec3(.068,.103,.25),smoothstep(.29,.93,h));
  float dist=length(d-sun);
  c+=vec3(.31,.28,.105)*pow(a,9.)+vec3(.39,.32,.16)*exp(-dist*8.);
  c=mix(c,vec3(1.,.984,.837),1.-smoothstep(.048,.051,dist));
  vec3 dir=normalize(vec3(.422,.285,-.865));
  vec3 delta=d-dir;
  float r=length(delta);
  vec2 moon=vec2(dot(delta,normalize(cross(dir,vec3(0.,1.,0.)))),delta.y)/.108;
  float rings=length(vec2(moon.x,(moon.y-moon.x*.35)*4.8));
  if(d.z<-.1 && rings<2.1 && (r>.108 || moon.y<moon.x*.35)){
    float band=smoothstep(1.28,1.34,rings)*(1.-smoothstep(1.43,1.53,rings))+.67*smoothstep(1.66,1.68,rings)*(1.-smoothstep(1.7,1.72,rings));
    c=mix(c,vec3(1.,.85,.78),band*.67);
  }
  if(r<.11){
    float rock=texture2D(uNoise,moon*.39).r;
    float illum=clamp(.24-.72*moon.x+.33*moon.y+.24*rock,0.,1.);
    vec3 disc=mix(vec3(.325,.28,.55),vec3(1.,.78,.68),illum);
    disc+=.14*pow(r/.11,6.);
    c=mix(c,disc,.86*(1.-smoothstep(.106,.109,r)));
  }
  if(h>.025){
    vec2 p=d.xz/(h+.13)*vec2(.132,.285)+vec2(uTime*.0012,0.);
    float n=texture2D(uNoise,p).r;
    float w=texture2D(uNoise,p*2.71+vec2(-uTime*.002,0.)).g;
    float density=n+.14*w;
    float mask=smoothstep(.57,.72,density)*smoothstep(.02,.115,h);
    vec3 clouds=mix(vec3(.97,.571,.507),vec3(.24,.205,.48),smoothstep(.19,.62,h));
    clouds+=vec3(.46,.26,.12)*pow(a,9.);
    clouds+=vec3(.35,.235,.159)*(1.-smoothstep(.54,.75,density));
    c=mix(c,clouds,.84*mask);
    float stars=texture2D(uNoise,d.xz*.97/(.34+h)).b;
    c+=vec3(.96,.85,1.)*stars*smoothstep(.35,.8,h)*(1.-mask);
  }
  gl_FragColor=vec4(c,1.);
}`;
  const glowV = `attribute vec3 aPos;attribute vec2 aUV;attribute float aAlpha;uniform mat4 uVP;varying vec2 vUV;varying float vAlpha;void main(){vUV=aUV;vAlpha=aAlpha;gl_Position=uVP*vec4(aPos,1.);}`;
  const glowF = `precision mediump float;varying vec2 vUV;varying float vAlpha;void main(){float r=length(vUV);float a=pow(max(0.,1.-r),2.3)*abs(vAlpha);vec3 color=vAlpha<0.?vec3(1.,.69,.25):vec3(.71,.34,1.);gl_FragColor=vec4(color,a);}`;
  function shader(kind, src) {
    const s = gl.createShader(kind);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(v, f) {
    let s = gl.createProgram();
    gl.attachShader(s, shader(gl.VERTEX_SHADER, v));
    gl.attachShader(s, shader(gl.FRAGMENT_SHADER, f));
    gl.linkProgram(s);
    if (!gl.getProgramParameter(s, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(s));
    return s;
  }
  let prog, sky, glow;
  try {
    prog = program(vertex, frag);
    sky = program(skyV, skyF);
    glow = program(glowV, glowF);
  } catch (e) {
    $('error').textContent = 'Ошибка запуска 3D-графики: ' + e.message;
    $('error').classList.remove('hidden');
    return;
  }
  const attrs = ['aPos', 'aColor', 'aUV', 'aMat'].map(k => gl.getAttribLocation(prog, k));
  const uniforms = Object.fromEntries(['uVP', 'uEye', 'uFog', 'uAtlas', 'uTime', 'uModel'].map(k => [k, gl.getUniformLocation(prog, k)]));
  const su = Object.fromEntries(['uRight', 'uUp', 'uForward', 'uAspect', 'uTime'].map(k => [k, gl.getUniformLocation(sky, k)]));
  const skyPos = gl.getAttribLocation(sky, 'aPos'),
    skyBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, skyBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  // Seamless hand-painted-style pixel materials. No network assets are required.
  const palette = [[100, 100, 100], [113, 151, 108], [143, 101, 82], [130, 128, 139], [118, 85, 56], [64, 118, 116], [163, 91, 224], [188, 59, 86], [72, 69, 100], [105, 77, 74], [160, 71, 228], [91, 82, 107], [169, 127, 104], [166, 173, 191], [95, 134, 124], [153, 110, 184]];
  function texHash(x, y, s) {
    let a = Math.imul(x + 128, 374761393) ^ Math.imul(y + 32, 668265263) ^ Math.imul(s + 9, 1274126177);
    a = Math.imul(a ^ a >>> 13, 1274126177);
    return ((a ^ a >>> 16) >>> 0) / 4294967296;
  }
  function texNoise(x, y, k, s) {
    let scale = 64 / k,
      a = x / scale,
      b = y / scale,
      i = Math.floor(a),
      j = Math.floor(b);
    let u = a - i,
      v = b - j;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    let h = (x, y) => texHash((x % k + k) % k, (y % k + k) % k, s);
    return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
  }
  function atlasData() {
    let pixels = new Uint8Array(1024 * 64 * 4);
    for (let m = 0; m < 16; m++) for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      let gr = texHash(x, y, m),
        n = texNoise(x, y, 8, m),
        n2 = texNoise(x, y, 3, m + 47),
        fine = texNoise(x, y, 16, m + 7);
      let base = palette[m].slice(),
        f = .82 + .25 * n + .12 * n2 + .09 * (gr - .5);
      switch (m) {
        case 1:
        case 5:
          f = .88 + .16 * n + .12 * fine + .08 * (gr - .5);
          if (n > .68 && fine > .56) base = [base[0] + 12, base[1] + 10, base[2] + 5];
          if (m === 1 && gr > .92) f *= 1.13;
          if (m === 5 && fine > .74) f *= 1.09;
          break;
        case 2:
          f = .78 + .25 * n + .16 * n2 + .12 * gr;
          if (fine > .78) base = [145, 123, 101];
          break;
        case 3:
        case 8:
          {
            let vein = Math.abs(n2 - .49);
            f = .75 + .27 * n + .10 * fine;
            if (vein < .029) f *= .60;else if (vein < .065) f *= 1.17;
            if (gr > .96) f *= 1.22;
            break;
          }
        case 4:
          {
            let groove = Math.sin(x * .49 + n2 * 4.5) + .39 * Math.sin(x * 1.27 + n * 3.);
            f = .90 + .11 * groove + .12 * n;
            if (groove < -.88) f *= .77;
            break;
          }
        case 6:
        case 10:
        case 15:
          {
            let line = Math.abs(Math.sin(x * .17 + y * .09 + n2 * 2.));
            f = .83 + .24 * n + .25 * line;
            if (line < .08) f *= 1.27;
            break;
          }
        case 9:
          {
            let edge = 8 + Math.round(texNoise(x, 0, 8, 7) * 12);
            if (y >= 64 - edge) {
              base = palette[1];
              f = .88 + .18 * n + .09 * gr;
            } else f = .72 + .3 * n + .18 * n2;
            if (y >= 62 - edge && y < 64 - edge) f *= .8;
            break;
          }
        case 11:
          f = .94 + .09 * n;
          break;
        case 12:
          f = .88 + .15 * n;
          break;
        case 13:
          f = .87 + .23 * n2 + .11 * fine;
          break;
        case 14:
          f = .85 + .22 * n;
          break;
      }
      let i = (y * 1024 + m * 64 + x) * 4;
      for (let j = 0; j < 3; j++) pixels[i + j] = Math.min(255, Math.round(base[j] * f));
      pixels[i + 3] = 255;
    }
    return pixels;
  }
  const atlasTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, atlasTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1024, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlasData());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  function makeNoiseMap() {
    const n = 256,
      pixels = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = 4 * (x + y * n);
      const sample = (k, s) => texNoise(x * .25, y * .25, k, s);
      const v = sample(6, 87) * .46 + sample(12, 21) * .26 + sample(24, 93) * .14 + sample(48, 75) * .09 + sample(96, 65) * .05;
      pixels[i] = Math.max(0, Math.min(255, 255 * ((v - .5) * 1.6 + .5)));
      pixels[i + 1] = 255 * sample(18, 878);
      pixels[i + 2] = texHash(x, y, 179) > .996 ? 255 : 0;
      pixels[i + 3] = 255;
    }
    const noiseMap = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, noiseMap);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(sky);
    gl.uniform1i(gl.getUniformLocation(sky, 'uNoise'), 1);
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog, 'uNoise'), 1);
  }
  makeNoiseMap();
  const faces = [{
    d: [1, 0, 0],
    v: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]
  }, {
    d: [-1, 0, 0],
    v: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]]
  }, {
    d: [0, 1, 0],
    v: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]
  }, {
    d: [0, -1, 0],
    v: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]
  }, {
    d: [0, 0, 1],
    v: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]]
  }, {
    d: [0, 0, -1],
    v: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]
  }];
  // Draw terrain in independently updatable sections. Vertex layout is XYZ, RGB, UV, material.
  const handBuf = gl.createBuffer(),
    outlineBuf = gl.createBuffer(),
    glowBuf = gl.createBuffer();
  const ga = ['aPos', 'aUV', 'aAlpha'].map(n => gl.getAttribLocation(glow, n));
  const gu = gl.getUniformLocation(glow, 'uVP');
  let glows = [],
    outlineStart = 0,
    handCount = 0,
    viewY = p.y + EYE,
    walkTime = 0,
    walkAmount = 0,
    swing = 0,
    lastOutline = '';
  const SUN = [-.406, .268, -.873];
  function light(n, shadow = 1) {
    const sun = Math.max(0, n[0] * SUN[0] + n[1] * SUN[1] + n[2] * SUN[2]);
    const sky = Math.max(0, n[1]);
    return [.48 + .31 * sky + sun * .98 * shadow, .56 + .31 * sky + sun * .73 * shadow, .79 + .23 * sky + sun * .38 * shadow];
  }
  function ao(x, y, z, f, v) {
    let a = f.d.findIndex(n => n !== 0),
      other = [0, 1, 2].filter(i => i !== a),
      b = other[0],
      c = other[1],
      s1 = v[b] === 0 ? -1 : 1,
      s2 = v[c] === 0 ? -1 : 1,
      base = [x + f.d[0], y + f.d[1], z + f.d[2]],
      p = base.slice(),
      q = base.slice(),
      r = base.slice();
    p[b] += s1;
    q[c] += s2;
    r[b] += s1;
    r[c] += s2;
    let n = Number(solid(get(...p))) + Number(solid(get(...q))) + Number(solid(get(...r)));
    return 1 - n * .092;
  }
  function shard(out, x, y, z, rad, h, angle, mat, lean = 0) {
    let a = [],
      b = [];
    for (let i = 0; i < 6; i++) {
      let ang = i * Math.PI / 3 + angle;
      a.push([x + Math.cos(ang) * rad * .65, y, z + Math.sin(ang) * rad * .65]);
      b.push([x + Math.cos(ang) * rad + lean * .68, y + h * .68, z + Math.sin(ang) * rad]);
    }
    let tip = [x + lean, y + h, z - .045];
    for (let i = 0; i < 6; i++) {
      let j = (i + 1) % 6,
        c = light([Math.cos(i * Math.PI / 3 + angle), 0, Math.sin(i * Math.PI / 3 + angle)]).map((v, k) => v * (mat === 6 ? 1.44 : 1.04));
      quad(out, [a[i], b[i], b[j], a[j]], mat, c);
      tri(out, b[i], tip, b[j], mat, c.map(v => v * 1.12));
    }
  }
  // Vertex occlusion and shadows only sample neighbours and these fixed sunward offsets.
  // The same offsets drive invalidation when a block changes.
  const shadowSteps = [[0, 1, -1], [-1, 1, -2], [-1, 1, -3], [-2, 2, -4], [-2, 2, -5], [-3, 2, -6], [-3, 3, -7], [-4, 3, -8], [-4, 3, -9]];
  function shadeAt(x, y, z) {
    for (const s of shadowSteps) {
      const t = get(x + s[0], y + s[1], z + s[2]);
      if (solid(t)) return t === 5 ? .26 : .11;
    }
    return 1;
  }
  const chunkSize = 8,
    side = W / chunkSize;
  const chunks = Array.from({
    length: side * side
  }, (_, i) => ({
    x: i % side * chunkSize,
    z: Math.floor(i / side) * chunkSize,
    terrain: gl.createBuffer(),
    detail: gl.createBuffer(),
    count: 0,
    fine: 0,
    sparks: [],
    top: 0
  }));
  const horizonBuf = gl.createBuffer();
  let horizonCount = 0;
  const TAU = Math.PI * 2;
  const tint = (c, f) => [c[0] * f, c[1] * f, c[2] * f];
  const blend = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const clamp = v => Math.max(0, Math.min(1, v));
  const uv00 = [0, 0],
    uv10 = [1, 0],
    uv01 = [0, 1],
    uv11 = [1, 1];
  const topUV = [uv01, uv11, uv10, uv00],
    sideUV = [uv00, uv01, uv11, uv10];
  // A reusable growable vertex stream avoids spreading a full world into temporary JS arrays.
  class Stream {
    constructor() {
      this.data = new Float32Array(32768);
      this.length = 0;
    }
    add(v, c, uv, m) {
      const i = this.length;
      if (i + 9 > this.data.length) {
        const larger = new Float32Array(this.data.length * 2);
        larger.set(this.data);
        this.data = larger;
      }
      const a = this.data;
      a[i] = v[0];
      a[i + 1] = v[1];
      a[i + 2] = v[2];
      a[i + 3] = c[0];
      a[i + 4] = c[1];
      a[i + 5] = c[2];
      a[i + 6] = uv[0];
      a[i + 7] = uv[1];
      a[i + 8] = m;
      this.length += 9;
    }
    upload(buf) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, this.length), gl.STATIC_DRAW);
      const count = this.length / 9;
      this.length = 0;
      return count;
    }
  }
  const land = new Stream(),
    decor = new Stream();
  function pushVert(out, v, c, uv, mat) {
    if (out instanceof Stream) out.add(v, c, uv, mat);else out.push(v[0], v[1], v[2], c[0], c[1], c[2], uv[0], uv[1], mat);
  }
  function tri(out, a, b, c, mat, col, uv) {
    pushVert(out, a, col, uv ? uv[0] : uv00, mat);
    pushVert(out, b, col, uv ? uv[1] : uv10, mat);
    pushVert(out, c, col, uv ? uv[2] : uv01, mat);
  }
  function quad(out, q, mat, cols, uv = sideUV) {
    const perVertex = Array.isArray(cols[0]);
    for (const i of [0, 1, 2, 0, 2, 3]) pushVert(out, q[i], perVertex ? cols[i] : cols, uv[i], mat);
  }
  function ring(x, y, z, rx, rz, n, angle = 0) {
    const a = [];
    for (let i = 0; i < n; i++) a.push([x + rx * Math.cos(i * TAU / n + angle), y, z + rz * Math.sin(i * TAU / n + angle)]);
    return a;
  }
  function join(out, a, b, material, col, variation = .25) {
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      quad(out, [a[i], b[i], b[j], a[j]], material, tint(col, 1 + variation * Math.cos((i + .5) * TAU / a.length + 2.6)));
    }
  }
  function trunk(x, y, z) {
    const foot = get(x, y - 1, z) !== 4;
    const shade = shadeAt(x, y, z);
    const a = ring(x + .5, y, z + .5, foot ? .61 : .405, foot ? .61 : .405, 8, .35);
    const b = ring(x + .5, y + 1, z + .5, .405, .405, 8, .35);
    const col = [.57 + .27 * shade, .51 + .19 * shade, .64 + .15 * shade];
    join(land, a, b, 4, col, .35);
    for (let i = 0; i < 8; i++) {
      let j = (i + 1) % 8;
      if (get(x, y + 1, z) !== 4) tri(land, b[i], b[j], [x + .5, y + 1, z + .5], 4, [1.34, 1.31, 1.18]);
      if (!solid(get(x, y - 1, z))) tri(land, a[i], a[j], [x + .5, y, z + .5], 4, col);
    }
    if (foot) {
      for (let i = 0; i < 4; i++) {
        const n = a[i * 2],
          m = a[(i * 2 + 1) % 8],
          point = [(n[0] + m[0]) / 2 + .37 * Math.cos(.72 + i * 1.57), y + .016, (n[2] + m[2]) / 2 + .37 * Math.sin(.72 + i * 1.57)];
        tri(decor, n, b[i * 2], point, 4, tint(col, .83));
        tri(decor, b[i * 2], m, point, 4, col);
      }
    }
  }
  // An individual bough corresponds to one mineable foliage cell. Its pitch and taper
  // follow the tree it grew on. Crown tips are purely decorative.
  function bough(x, y, z) {
    const owner = crowns[idx(x, y, z)] - 1,
      root = forest[owner];
    const dx = root ? x - root.x : 0,
      dz = root ? z - root.z : 0;
    let a = Math.atan2(dz, dx),
      r = rand(x, z, y + 139),
      h = Math.hypot(dx, dz);
    const layer = root ? y - root.base : 0;
    const c = x + .5,
      s = z + .5,
      d = Math.cos(a),
      e = Math.sin(a);
    const apex = h === 0 && layer === 2;
    const shade = shadeAt(x, y, z),
      k = .75 + .21 * r + .14 * layer;
    const col = tint(root && root.copper ? [2.36, .91, .41] : [.67, .96, .90], k * (.74 + .26 * shade));
    if (apex) {
      for (let i = 0; i < 3; i++) {
        const n = 10,
          w = 1.5 - i * .36,
          py = y - .46 + i * .93;
        const base = ring(c, py, s, w, w, n, r + i * .4);
        const point = [c, py + 1.94 + (root?.height || 0) * .35, s];
        for (let j = 0; j < n; j++) {
          base[j][1] -= rand(x, z, j + i * 4) * .42;
        }
        for (let j = 0; j < n; j++) {
          const l = (j + 1) % n;
          tri(land, base[j], base[l], point, 5, tint(col, .79 + .23 * Math.cos(j * .628 + 2.5) + .22 * rand(x, z, l + i)));
          tri(land, base[j], base[l], [c, py - .38, s], 5, tint(col, .45));
        }
      }
      return;
    }
    const tilt = .12 + .09 * h,
      length = .61 + .22 * r;
    const tip = [c - d * .31, y + 1.16 + .19 * r, s - e * .31];
    const low = [c, y + .02, s];
    const q = ring(c, y + .34, s, length, length, 6, a);
    for (let j = 0; j < 6; j++) {
      const t = j * TAU / 6,
        k = Math.cos(t);
      q[j][1] += -tilt * k + j % 2 * .14;
      q[j][0] += d * .16 * k * k;
      q[j][2] += e * .16 * k * k;
    }
    for (let j = 0; j < 6; j++) {
      const l = (j + 1) % 6;
      tri(land, q[j], q[l], tip, 5, tint(col, .88 + .28 * Math.cos((j + .5) * TAU / 6 + a + 2.25)));
      tri(land, q[j], q[l], low, 5, tint(col, .52));
    }
  }
  function meadow(x, y, z, shadow, path) {
    const r = rand(x, z, 61);
    if (r < .09 + path * .57) {
      if (r < .05 + path * .16) {
        const px = x + .24 + rand(x, z, 179) * .51,
          pz = z + .19 + rand(x, z, 291) * .62;
        const rad = .07 + .17 * rand(x, z, 282);
        const a = ring(px, y, pz, rad * 1.4, rad, 5, r * 14),
          b = ring(px + .02, y + rad * .29, pz, rad, rad * .7, 5, r * 14);
        join(decor, a, b, 3, [.75, .71, .83]);
        for (let i = 1; i < 4; i++) tri(decor, b[0], b[i], b[i + 1], 3, [1.06, 1.01, 1.03]);
      }
      return;
    }
    const n = 3 + Math.floor(r * 7);
    const k = .74 + .32 * shadow;
    for (let i = 0; i < n; i++) {
      const a = rand(x, z, 80 + i) * TAU,
        px = x + .12 + rand(x, z, 92 + i) * .76,
        pz = z + .10 + rand(x, z, 105 + i) * .8;
      const h = (.13 + rand(x, z, 121 + i) * .26) * (.63 + r * .66),
        w = .027 + rand(x, z, 142 + i) * .027;
      const dx = Math.cos(a),
        dz = Math.sin(a),
        tip = [px + dx * .13, y + h, pz + dz * .13];
      const c = tint([.54 + .54 * shadow, .81 + .18 * shadow, .92], k);
      decor.add([px + dz * w, y, pz - dx * w], tint(c, .6), uv00, 16);
      decor.add([px - dz * w, y, pz + dx * w], tint(c, .7), uv10, 16);
      decor.add(tip, tint(c, 1.32 + r * .4), i < 3 && r > .91 ? uv00 : uv01, 16);
      if (i < 3 && r > .91) {
        const tone = r > .956 ? [1., .73, .26] : [.88, .70, 1.];
        const top = [tip[0], tip[1] + .09, tip[2]];
        const petals = ring(tip[0], tip[1] + .065, tip[2], .062, .062, 5, a);
        for (let j = 0; j < 5; j++) {
          const pt = petals[j],
            next = petals[(j + 1) % 5];
          tri(decor, tip, pt, next, 17, tint(tone, .79 + .07 * j));
          tri(decor, pt, next, top, 17, [1.12, .84, .42]);
        }
      }
    }
  }
  function pathWeight(x, z) {
    if (z < 29 || z > 51) return 0;
    const d = x - 32 - Math.sin((z - 30) * .43) * 1.6;
    return clamp(1.63 - Math.abs(d) * .83 + rand(x, z, 33) * .46) * clamp((52 - z) * .25);
  }
  function writeBlock(x, y, z, id, chunk) {
    if (id === 5 && crowns[idx(x, y, z)]) {
      bough(x, y, z);
      return;
    }
    if (id === 4 && trees[idx(x, y, z)]) {
      trunk(x, y, z);
      return;
    }
    if (id === 6) {
      chunk.sparks.push({
        x: x + .5,
        y: y + .5,
        z: z + .5,
        r: 1.04,
        a: .32
      });
      const angle = rand(x, z, 41) * TAU;
      shard(land, x + .50, y + .02, z + .50, .25, 1.05, angle, 6, .06);
      shard(land, x + .25, y + .02, z + .61, .13, .69, angle + .6, 6, -.13);
      shard(land, x + .73, y + .02, z + .43, .12, .43, angle - .8, 6, .12);
      return;
    }
    if (id === 7) {
      const bush = ring(x + .5, y + .19, z + .5, .39, .39, 7);
      for (let i = 0; i < 7; i++) {
        const pt = bush[i],
          next = bush[(i + 1) % 7];
        tri(land, pt, next, [x + .5, y + .47, z + .5], 5, [.82, 1., .51]);
        tri(land, pt, next, [x + .5, y, z + .5], 5, [.58, .71, .46]);
        if (i % 2 === 0) shard(land, (pt[0] + x + .5) * .5, y + .28, (pt[2] + z + .5) * .5, .105, .19, i, 7, .016);
      }
      return;
    }
    const path = id === 1 && y === height(x, z) ? pathWeight(x, z) : 0;
    const variation = .95 + rand(x, z, y) * .1;
    for (const f of faces) {
      const [dx, dy, dz] = f.d,
        neighbor = get(x + dx, y + dy, z + dz);
      if (solid(neighbor) && neighbor !== 5 && neighbor !== 4) continue;
      if (neighbor === id && id !== 4 && id !== 5) continue;
      const shadow = shadeAt(x, y, z);
      let col = light(f.d, shadow),
        material = id;
      if (id === 1) {
        if (dy === 1) {
          const shade = clamp(.24 + noise(x, z, 6, 171) * .88);
          col = blend([.47 + .40 * shadow, .67 + .32 * shadow, .93 + .07 * shadow], [1.25 * col[0], 1.13 * col[1], .86 * col[2]], shade);
          if (z >= 28 && z <= 52 && x >= 27 && x <= 37 && y === height(x, z)) material = 19;
        } else if (dy === 0) material = 9;else material = 2;
      }
      const q = f.v.map(a => [x + a[0], y + a[1], z + a[2]]);
      const cols = f.v.map(v => {
        let k = ao(x, y, z, f, v) * variation;
        if (dy === 1) {
          const sx = x + v[0],
            sz = z + v[2];
          const shade = .25 * (shadeAt(sx, y, sz) + shadeAt(sx - 1, y, sz) + shadeAt(sx, y, sz - 1) + shadeAt(sx - 1, y, sz - 1));
          k *= .60 + .40 * shade;
        }
        const vcol = tint(col, k);
        if (dy === 1 && id === 1) {
          const gx = x + v[0],
            gz = z + v[2];
          for (let xx = gx - 1; xx <= gx; xx++) for (let zz = gz - 1; zz <= gz; zz++) {
            const here = get(xx, y + 1, zz);
            if (here === 6) {
              vcol[0] += .38;
              vcol[1] += .035;
              vcol[2] += .79;
            }
            if (here === 4) {
              vcol[0] *= .78;
              vcol[1] *= .78;
              vcol[2] *= .84;
            }
          }
        }
        if (id === 1 && !v[1]) {
          vcol[0] *= .76;
          vcol[1] *= .81;
          vcol[2] *= .86;
        }
        return vcol;
      });
      quad(land, q, material, cols, dy ? topUV : sideUV);
      if (id === 1 && dy === 1 && !neighbor) meadow(x, y + 1.006, z, shadow, path);
    }
  }

  // The arch ornament is tied to the surviving structural blocks.
  function shrine(chunk) {
    const y = height(32, 30) + 1,
      cx = 32.5,
      cy = y + 2.55,
      cz = 30.5;
    if (get(30, y + 2, 30) !== 8 || get(34, y + 2, 30) !== 8) return;
    const gold = [.93, .607, .305],
      edge = [.49, .304, .20],
      slate = [.19, .176, .28],
      rune = [.94, .72, 1.3];
    function bracket(px, py, pz, w, h, d, c) {
      const q = [[px - w, py - h, pz - d], [px + w, py - h, pz - d], [px + w, py - h, pz + d], [px - w, py - h, pz + d]];
      const b = q.map(v => [v[0], py + h, v[2]]);
      join(land, q, b, 17, c, .32);
      quad(land, b, 17, tint(c, 1.26));
      quad(land, q, 17, tint(c, .60));
    }
    for (const sign of [-1, 1]) {
      let ax = cx + sign * 2;
      for (let i = 1; i <= 4; i++) {
        if (get(Math.floor(ax), y + i, 30) !== 8) continue;
        bracket(ax, y + i + .04, cz, .556, .043, .55, i === 1 || i === 4 ? edge : slate);
        if (i === 1 || i === 4) bracket(ax, y + i + .16, cz, .54, .022, .54, gold);
        for (let facing of [-1, 1]) {
          const zz = cz + facing * .508,
            py = y + i + .53;
          bracket(ax, py, zz, .165, .31, .016, [.093, .071, .149]);
          const uv = [[0, .22], [.115, 0], [0, -.22], [-.115, 0]];
          for (let l = 0; l < 4; l++) {
            const a = uv[l],
              b = uv[(l + 1) % 4];
            const pt = (v, f) => [ax + v[0] * f, py + v[1] * f, zz + facing * .027];
            quad(land, [pt(a, 1), pt(b, 1), pt(b, .68), pt(a, .68)], 17, i === 2 ? rune : gold);
          }
        }
      }
      if (get(Math.floor(ax), y + 4, 30) === 8) {
        bracket(ax, y + 4.91, cz, .62, .095, .64, slate);
        bracket(ax, y + 5.025, cz, .51, .027, .51, gold);
        const q = ring(ax, y + 5.05, cz, .50, .50, 4, .78);
        for (let j = 0; j < 4; j++) tri(land, q[j], q[(j + 1) % 4], [ax + sign * .17, y + 5.99, cz], 17, tint(slate, .84 + .24 * j));
      }
    }
    if (get(32, y + 5, 30) === 8) {
      for (let sign of [-1, 1]) {
        const zz = cz + sign * .51;
        for (let i = 0; i < 4; i++) {
          const a = i * TAU / 4,
            b = (i + 1) * TAU / 4;
          const pos = (a, r) => [cx + r * Math.sin(a), y + 5.5 + r * Math.cos(a), zz];
          quad(land, [pos(a, .49), pos(a, .36), pos(b, .36), pos(b, .49)], 17, gold);
          tri(land, pos(a, .255), [cx, y + 5.5, zz + .16 * sign], pos(b, .255), 17, tint(rune, .63 + i * .14));
        }
      }
    }
    const center = [cx, cy, cz];
    const point = (angle, r, d = 0) => [cx + 1.24 * r * Math.cos(angle), cy + 1.59 * r * Math.sin(angle), cz + d];
    const steps = 48;
    for (let i = 0; i < steps; i++) {
      const a = TAU * i / steps,
        b = TAU * (i + 1) / steps;
      const disk = v => [.5 + .5 * Math.cos(v), .5 + .5 * Math.sin(v)];
      tri(land, center, point(a, 1), point(b, 1), 10, [1, 1, 1], [[.5, .5], disk(a), disk(b)]);
      for (let sign of [-1, 1]) {
        const band = (l, h, c, d) => quad(land, [point(a, l, d * sign), point(a, h, d * sign), point(b, h, d * sign), point(b, l, d * sign)], 17, c);
        band(.982, 1.018, rune, .018);
        if (i % 6 !== 0) band(1.05, 1.088, gold, .04);
        if (i % 2 === 0) band(1.12, i % 6 === 0 ? 1.23 : 1.16, rune, .075);
      }
    }
    chunk.sparks.push({
      x: cx,
      y: cy,
      z: cz,
      r: 3.4,
      a: .62,
      rift: true
    });
  }
  function buildHorizon() {
    // Distant ridged granite, fracture faces and evergreen silhouettes in two depth layers.
    for (let layer = 0; layer <= 1; layer++) {
      const n = 176,
        peaks = [],
        mid = [],
        base = [],
        radius = layer ? 51 : 65;
      for (let i = 0; i < n; i++) {
        const a = i * TAU / n,
          dx = Math.sin(a),
          dz = -Math.cos(a);
        const f = texNoise(dx * 28 + 31, dz * 28 + 31, 8, 521 + layer);
        const broken = texHash(i, layer, 498);
        const high = layer ? 12 + f * 10 + broken * 2 : 16 + Math.pow(f, 1.35) * 30 + broken * 5;
        const r = radius + broken * 3;
        peaks.push([32 + r * dx, high, 32 + r * dz]);
        mid.push([32 + (r - 4) * dx + 1.1, high * .65, 32 + (r - 4) * dz + 2]);
        base.push([32 + (r - 5) * dx, -7, 32 + (r - 5) * dz]);
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n,
          angle = TAU * i / n;
        const warmth = Math.pow(Math.max(0, Math.cos(angle + .44)), 6);
        const albedo = layer ? blend([.263, .27, .427], [.68, .46, .474], warmth) : blend([.447, .412, .608], [.926, .603, .471], warmth);
        const k = peaks[i][1] > peaks[j][1] ? 1.085 : .89;
        const shade = tint(albedo, k);
        tri(land, peaks[i], peaks[j], mid[j], 18, shade);
        tri(land, peaks[i], mid[i], mid[j], 18, tint(shade, .91));
        quad(land, [mid[i], base[i], base[j], mid[j]], 18, [tint(shade, .91), albedo, albedo, shade]);
        if (!layer && peaks[i][1] > 26) {
          const p = peaks[i],
            tip = [p[0], p[1] + .06, p[2]],
            lerp = (v, k) => blend(p, v, k).map((x, i) => i === 1 ? x + .04 : x);
          tri(land, tip, lerp(peaks[j], .76), lerp(mid[j], .24), 18, blend(shade, [1., .86, .82], .54));
          tri(land, tip, lerp(mid[j], .24), lerp(mid[i], .14), 18, blend(shade, [.89, .81, 1.], .34));
        }
        if (layer) {
          for (let t = 0; t < 3; t++) {
            const p = blend(peaks[i], peaks[j], t / 3);
            const r = .34 + .66 * texHash(i, t, 5);
            const v = [Math.cos(angle) * r, 0, Math.sin(angle) * r];
            const l = p.map((n, k) => n - v[k]),
              b = p.map((n, k) => n + v[k]);
            l[1] -= .48;
            b[1] -= .48;
            tri(land, l, [p[0], p[1] + r * 3.1, p[2]], b, 18, tint(albedo, .87));
          }
        }
      }
    }
    for (const [x, y, z, r] of [[11, 19, 3, 3.8], [41, 20, 10, 2.4], [45, 21.6, 9, .76], [38, 18.6, 8, .50], [6, 22, 44, 3.5], [53, 15, 62, 3.2]]) {
      const n = 9,
        a = ring(x, y, z, r, r * .79, n),
        b = ring(x + .1, y - r * .56, z, r * .73, r * .65, n);
      for (let i = 0; i < n; i++) {
        a[i][1] += texHash(x, i, 4) * r * .24;
        a[i][0] += (texHash(x, i, 13) - .5) * .51;
        a[i][2] += (texHash(x, i, 17) - .5) * .40;
        b[i][1] -= texHash(x, i, 5) * r * .34;
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const col = [.29, .237, .386],
          f = .86 + .40 * texHash(x, i, 7);
        const lip = a[i].slice(),
          nextLip = a[j].slice();
        lip[1] -= .22;
        nextLip[1] -= .22;
        quad(land, [a[i], a[j], nextLip, lip], 18, tint([.392, .46, .452], f));
        tri(land, lip, nextLip, b[j], 18, tint(col, f));
        tri(land, b[j], b[i], lip, 18, tint(col, f * .82));
        const point = [x + .33, y - r * 1.38, z];
        const cut = blend(b[i], point, .69);
        cut[0] -= .12;
        tri(land, b[i], b[j], cut, 18, tint(col, f * .77));
        tri(land, b[j], point, cut, 18, tint(col, f * .61));
        tri(land, point, b[i], cut, 18, tint(col, f * .71));
        tri(land, a[i], a[j], [x, y + r * .24, z], 18, [.53, .50, .53]);
      }
      if (r > 2) {
        for (let i = 0; i < 7; i++) {
          const posX = x + r * (texHash(x, i, 11) - .5),
            hh = r * (.31 + texHash(x, i, 24) * .51);
          tri(land, [posX - .27 * hh, y, z], [posX + .27 * hh, y, z], [posX, y + hh, z], 18, [.26, .25, .375]);
        }
      }
    }
    horizonCount = land.upload(horizonBuf);
  }
  function refresh(chunk) {
    chunk.sparks.length = 0;
    chunk.top = 0;
    for (let z = chunk.z; z < chunk.z + chunkSize; z++) for (let x = chunk.x; x < chunk.x + chunkSize; x++) {
      for (let y = 0; y < H; y++) {
        const id = get(x, y, z);
        if (!id) continue;
        chunk.top = Math.max(chunk.top, y + 1);
        writeBlock(x, y, z, id, chunk);
      }
    }
    if (chunk.x === 32 && chunk.z === 24) shrine(chunk);
    chunk.count = land.upload(chunk.terrain);
    chunk.fine = decor.upload(chunk.detail);
  }
  function rebuild(x, y, z) {
    if (x === undefined) {
      buildHorizon();
      for (const chunk of chunks) refresh(chunk);
    } else {
      const dirty = new Set();
      function mark(xx, zz) {
        if (xx >= 0 && xx < W && zz >= 0 && zz < W) dirty.add(Math.floor(zz / chunkSize) * side + Math.floor(xx / chunkSize));
      }
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) mark(x + i, z + j);
      for (const s of shadowSteps) {
        for (const i of [-1, 1]) for (const j of [-1, 1]) mark(x - s[0] + i, z - s[2] + j);
      }
      if (z === 30 && x >= 30 && x <= 34) mark(32, 30);
      for (const i of dirty) refresh(chunks[i]);
    }
    glows = chunks.flatMap(c => c.sparks);
  }
  function buildHand() {
    // First-person survey pick. Model coordinates are centred on the grip.
    const out = [],
      PI = Math.PI,
      metal = 13,
      violet = 6;
    const brass = [201, 136, 68],
      gold = [244, 186, 99],
      trim = [116, 76, 53],
      obsidian = [46, 44, 68],
      bevel = [95, 100, 132],
      steel = [163, 172, 198],
      strap = [79, 51, 43],
      glove = [57, 43, 41],
      cloak = [38, 46, 68],
      inlay = [130, 66, 231];
    const sub = (a, b) => a.map((v, i) => v - b[i]),
      dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const unit = a => a.map(v => v / (Math.hypot(...a) || 1));
    function turn([x, y, z]) {
      const a = .205,
        b = .26,
        c = x * Math.cos(a) + y * Math.sin(a),
        d = y * Math.cos(a) - x * Math.sin(a);
      return [c * Math.cos(b) - z * Math.sin(b), d, c * Math.sin(b) + z * Math.cos(b) - y * .10];
    }
    function face(points, paint, finish = 0) {
      const q = points.map(turn);
      let n = unit(cross(sub(q[1], q[0]), sub(q[2], q[0])));
      if (dot(n, [-.54, .20, .82]) < 0) n = n.map(v => -v);
      const key = Math.max(0, dot(n, [-.63, .69, .34])),
        sky = Math.max(0, n[1]),
        edge = Math.pow(Math.abs(dot(n, [.13, .91, .39])), 9),
        sheen = Math.pow(Math.max(0, dot(n, [-.54, .52, .66])), 23);
      let base = .67 + .46 * key + sky * .13;
      let c = paint.map((v, i) => {
        if (finish === 2) return v / [163, 91, 224][i] * (.86 + .26 * key);
        let value = v * (base + [.02, 0, .08][i]) + finish * (sheen * 80 + edge * 62) + sky * [10, 10, 14][i];
        return value / [166, 173, 191][i];
      });
      const m = finish === 2 ? violet : metal;
      for (let i = 1; i < q.length - 1; i++) {
        pushVert(out, q[0], c, [.08, .1], m);
        pushVert(out, q[i], c, [.92, .1], m);
        pushVert(out, q[i + 1], c, [.6, .93], m);
      }
    }
    // Loft a ring of sections about the centreline. Use a constant cross-section basis on bends.
    function tube(path, paint, finish = 0, steps = 8, axis = [0, 0, 1]) {
      let prev = null;
      for (let j = 0; j < path.length; j++) {
        const v = path[j],
          dir = unit(sub(path[Math.min(path.length - 1, j + 1)].slice(0, 3), path[Math.max(0, j - 1)].slice(0, 3)));
        const e = unit(cross(dir, axis)),
          f = cross(e, dir);
        const ring = Array.from({
          length: steps
        }, (_, i) => {
          let a = PI * (2 * i + 1) / steps,
            rx = Math.cos(a) * v[3],
            ry = Math.sin(a) * (v[4] || v[3]);
          return e.map((s, k) => s * rx + f[k] * ry + v[k]);
        });
        if (prev) for (let k = 0; k < steps; k++) {
          let a = (k + 1) % steps;
          face([prev[k], prev[a], ring[a], ring[k]], paint, finish);
        }
        if (!j || j === path.length - 1) face(ring, paint, finish);
        prev = ring;
      }
    }
    const shaft = (a, b, r1, r2, color, f = 0) => tube([[0, a, 0, r1], [0, b, 0, r2]], color, f);
    shaft(-.24, .63, .039, .037, strap);
    for (let i = 0; i < 6; i++) shaft(.085 + i * .039, .118 + i * .039, .044, .046, [76, 49, 39]);
    for (let i = 0; i < 5; i++) {
      let a = .095 + i * .039;
      tube([[-.036, a, .029, .006], [0, a + .013, .044, .006], [.038, a + .022, .026, .006]], trim, 0, 4);
    }
    shaft(.31, .345, .051, .056, brass, 1);
    shaft(.345, .48, .054, .041, obsidian, 1);
    shaft(.36, .372, .057, .055, inlay, 2);
    shaft(.40, .41, .054, .054, brass, 1);
    shaft(.44, .49, .055, .073, brass, 1);
    shaft(.472, .50, .078, .082, trim, 1);
    shaft(.49, .645, .083, .086, obsidian, 1);
    shaft(.64, .666, .085, .077, brass, 1);
    shaft(.665, .695, .063, .048, obsidian, 1);
    shaft(.694, .702, .046, .039, inlay, 2);
    // Tapered quill and broad chisel. Each blade has a raised ridge, a light bevel and a recessed channel.
    function blade(stations) {
      let prev;
      for (let [x, y, h, w] of stations) {
        const crossSection = [[1, 0], [.68, .74], [.0, 1], [-.64, .77], [-1, 0], [-.64, -.77], [0, -1], [.68, -.74]].map(([dy, dz]) => [x, y + dy * h, dz * w]);
        if (prev) for (let i = 0; i < 8; i++) {
          let k = (i + 1) % 8;
          face([prev[i], crossSection[i], crossSection[k], prev[k]], [steel, bevel, obsidian, steel, steel, obsidian, bevel, steel][i], 1);
        }
        prev = crossSection;
      }
      face(prev, steel, 1);
      for (let j = 0; j < stations.length - 2; j++) {
        function line(s, u) {
          const [x, y, h, w] = s;
          return [x, y + h * u, w * (1 - .38 * u) + .002];
        }
        const a = stations[j],
          b = stations[j + 1];
        face([line(a, .09), line(b, .09), line(b, .31), line(a, .31)], inlay, 2);
      }
    }
    blade([[-.05, .566, .114, .064], [-.145, .577, .095, .055], [-.274, .548, .069, .042], [-.386, .484, .048, .03], [-.478, .39, .032, .018], [-.555, .266, .003, .003]]);
    blade([[.04, .561, .107, .067], [.16, .557, .088, .05], [.212, .534, .077, .037], [.298, .469, .085, .029], [.359, .411, .12, .009]]);
    function jewel(r, z, r2, d, col, finish, steps = 8) {
      tube([[0, .567, z, r], [0, .567, z + d, r2]], col, finish, steps, [0, 1, 0]);
    }
    jewel(.122, -.077, .122, .151, obsidian, 1);
    jewel(.124, .074, .107, .023, brass, 1);
    jewel(.101, .097, .097, .012, obsidian, 1);
    jewel(.085, .109, .074, .007, gold, 1);
    jewel(.069, .116, .026, .034, [146, 70, 227], 2);
    jewel(.028, .15, .014, .006, [193, 136, 255], 2);
    // A thin polished gold surround marks the crystal's four axial facets.
    for (let i = 0; i < 4; i++) {
      let a = PI * i / 2,
        x = Math.cos(a),
        y = Math.sin(a);
      face([[x * .097, .567 + y * .097, .116], [x * .078 - y * .013, .567 + y * .078 + x * .013, .114], [x * .054, .567 + y * .054, .13], [x * .078 + y * .013, .567 + y * .078 - x * .013, .114]], gold, 1);
    }
    // Articulated gauntlet with a palm, four curled fingers, thumb, wrist bindings and cuff.
    tube([[.87, -1.34, .075, .22, .21], [.4, -.54, .17, .16, .135], [.245, -.24, .135, .139, .118], [.1, -.114, .08, .113, .105]], cloak);
    tube([[.199, -.216, .127, .148, .127], [.164, -.167, .109, .16, .133], [.094, -.095, .076, .112, .103]], strap);
    tube([[.196, -.209, .123, .155, .132], [.184, -.194, .118, .157, .133]], brass, 1);
    tube([[.122, -.116, .091, .132, .113], [.114, -.106, .084, .126, .112]], trim, 1);
    tube([[.11, -.15, .079, .095, .086], [.035, -.095, .031, .111, .09], [.038, .052, .005, .112, .088], [.044, .089, .0, .079, .068]], glove);
    for (let i = 0; i < 4; i++) {
      let y = .067 - i * .051,
        x = i * .004,
        r = i === 3 ? .023 : .027;
      tube([[.028, y - .017, -.064, r], [-.050 + x, y - .011, -.055, r], [-.079 + x, y, -.008, r], [-.067 + x, y + .002, .047, r], [-.03 + x, y + .001, .079, r * .92], [.01 + x, y - .006, .076, r * .6]], i === 0 ? [80, 56, 47] : [70 - i * 4, 52 - i * 2, 50 - i], 0, 7, [0, 1, 0]);
    }
    tube([[.118, -.06, .044, .043], [.095, -.012, .076, .049], [.052, .046, .084, .038], [.008, .078, .075, .035], [-.019, .083, .049, .024]], strap, 0, 8, [0, 0, 1]);
    // The brass clasp follows the wrist's slanted oval, with the rivet sunk into the leather.
    const plate = [[.092, -.105, .195], [.160, -.126, .223], [.17, -.188, .24], [.106, -.184, .224]];
    const socket = [.128, -.15, .242];
    for (let i = 0; i < 4; i++) face([plate[i], plate[(i + 1) % 4], socket], i % 2 ? trim : gold, 1);
    face([[.111, -.125, .233], [.145, -.143, .243], [.149, -.171, .249], [.113, -.166, .239]], obsidian, 1);
    face([[.12, -.136, .241], [.139, -.143, .25], [.139, -.162, .253], [.12, -.159, .246]], inlay, 2);
    tube([[.282, -.299, .145, .153, .131], [.269, -.279, .14, .151, .13]], glove);
    tube([[.279, -.292, .143, .156, .135], [.274, -.286, .142, .155, .134]], brass, 1);
    gl.bindBuffer(gl.ARRAY_BUFFER, handBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW);
    handCount = out.length / 9;
  }
  rebuild();
  buildHand();
  function mul(a, b) {
    const r = new Float32Array(16);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) r[i * 4 + j] += a[k * 4 + j] * b[i * 4 + k];
    return r;
  }
  function basis(yaw, pitch) {
    let ca = Math.cos(yaw),
      sa = Math.sin(yaw),
      cp = Math.cos(pitch),
      sp = Math.sin(pitch);
    return {
      r: [ca, 0, sa],
      u: [-sa * sp, cp, ca * sp],
      f: [sa * cp, sp, -ca * cp]
    };
  }
  function projection(aspect, fov = 60) {
    let f = 1 / Math.tan(fov * Math.PI / 360),
      near = .075,
      far = 150;
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0];
  }
  function vp(x, y, z, yaw, pitch, aspect) {
    let {
        r,
        u,
        f
      } = basis(yaw, pitch),
      b = f.map(v => -v),
      dot = v => v[0] * x + v[1] * y + v[2] * z;
    let view = [r[0], u[0], b[0], 0, r[1], u[1], b[1], 0, r[2], u[2], b[2], 0, -dot(r), -dot(u), -dot(b), 1];
    return mul(projection(aspect), view);
  }
  // Most meshes are static. A vertex array remembers the layout across draws and buffer updates.
  const vao = gl.getExtension?.('OES_vertex_array_object');
  const layouts = new Map(),
    sizes = [3, 3, 2, 1],
    offsets = [0, 12, 24, 32];
  function mesh(buffer, count, draw = gl.TRIANGLES, offset = 0) {
    if (!count) return;
    let layout = layouts.get(buffer);
    if (layout) vao.bindVertexArrayOES(layout);
    else {
      if (vao) {
        layout = vao.createVertexArrayOES();
        if (layout) {
          layouts.set(buffer, layout);
          vao.bindVertexArrayOES(layout);
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      for (let i = 0; i < attrs.length; i++) {
        gl.enableVertexAttribArray(attrs[i]);
        gl.vertexAttribPointer(attrs[i], sizes[i], gl.FLOAT, false, 36, offsets[i]);
      }
    }
    gl.drawArrays(draw, offset, count);
    if (layout) vao.bindVertexArrayOES(null);
    else for (const a of attrs) gl.disableVertexAttribArray(a);
  }
  function outline(hit) {
    // Four gold corners mark the face that receives the new block.
    const key = hit.id + '@' + hit.q.join(',') + '/' + (hit.prev ? hit.prev.join(',') : '');
    if (key !== lastOutline) {
      const q = hit.q;
      const out = [];
      const face = hit.prev && faces.find(f => f.d.every((n, i) => q[i] + n === hit.prev[i]));
      if (face && solid(hit.id)) {
        const world = face.v.map(v => v.map((n, i) => n + q[i] + face.d[i] * .008));
        for (let j = 0; j < 4; j++) {
          const a = world[j],
            b = world[(j + 1) % 4];
          const e = world[(j + 3) % 4],
            f = world[(j + 2) % 4];
          for (let t of [0, .82]) {
            const p = blend(a, b, t),
              r = blend(a, b, t + .18);
            const s = blend(blend(a, e, .017), blend(b, f, .017), t);
            const l = blend(blend(a, e, .017), blend(b, f, .017), t + .18);
            quad(out, [p, r, l, s], 17, [1.15, .948, .685]);
          }
        }
      }
      const [x, y, z] = q,
        w = .004;
      const box = [[x - w, y - w, z - w], [x + 1 + w, y - w, z - w], [x + 1 + w, y + 1 + w, z - w], [x - w, y + 1 + w, z - w], [x - w, y - w, z + 1 + w], [x + 1 + w, y - w, z + 1 + w], [x + 1 + w, y + 1 + w, z + 1 + w], [x - w, y + 1 + w, z + 1 + w]];
      for (let edge of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) {
        for (let i of edge) pushVert(out, box[i], [.9, .83, .76], uv00, 17);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, outlineBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.DYNAMIC_DRAW);
      outlineStart = out.length / 9 - 24;
      lastOutline = key;
    }
    if (outlineStart) mesh(outlineBuf, outlineStart);
    mesh(outlineBuf, 24, gl.LINES, outlineStart);
  }

  // Fixed capacity for mobile: a dense field of placed crystals cannot grow allocations each frame.
  const haloArray = new Float32Array(36 * 160);
  const corners2D = [-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1];
  const effectBuffer = gl.createBuffer();
  const effects = new Stream();
  let fragments = [];
  function burst(x, y, z, id) {
    const color = id === 6 ? [.91, .54, 1.] : palette[id].map(c => c / 255);
    const start = performance.now();
    for (let i = 0; i < 9; i++) {
      const a = TAU * (i / 9 + rand(x, z, i + 271) * .07),
        r = rand(x, y, i + 21);
      fragments.push({
        start,
        x: x + .5,
        y: y + .5,
        z: z + .5,
        dx: Math.cos(a) * (1.2 + r),
        dz: Math.sin(a) * (1.2 + r),
        dy: 1.55 + 1.86 * rand(z, y, i + 111),
        c: tint(color, .73 + .53 * r),
        size: .036 + r * .045
      });
    }
    if (fragments.length > 36) fragments.splice(0, fragments.length - 36);
  }
  function drawFragments() {
    if (!fragments.length) return;
    const now = performance.now();
    for (let i = fragments.length - 1; i >= 0; i--) {
      const v = fragments[i],
        t = (now - v.start) * .001;
      if (t > .46) {
        fragments.splice(i, 1);
        continue;
      }
      const x = v.x + t * v.dx,
        y = v.y + v.dy * t - 7.9 * t * t,
        z = v.z + t * v.dz;
      const s = v.size * (1 - t / .46),
        u = s * Math.sin(t * 7 + i),
        w = s * Math.cos(t * 7 + i);
      const a = [x + u, y, z + w],
        b = [x - u, y, z - w],
        c = [x + w, y - s, z - u],
        d = [x - w, y + s, z + u];
      tri(effects, a, b, c, 17, v.c);
      tri(effects, b, d, c, 17, tint(v.c, 1.32));
      tri(effects, d, a, c, 17, tint(v.c, .64));
    }
    if (effects.length) mesh(effectBuffer, effects.upload(effectBuffer));
  }
  function renderGlows(b, matrix, x, y, z, t) {
    let count = 0;
    function add(cx, cy, cz, r, alpha, flat = false) {
      if (count + 36 > haloArray.length) return;
      for (let i = 0; i < 12; i += 2) {
        const u = corners2D[i],
          v = corners2D[i + 1];
        haloArray[count++] = cx + (flat ? u : b.r[0] * u + b.u[0] * v) * r;
        haloArray[count++] = cy + (flat ? v : b.r[1] * u + b.u[1] * v) * r;
        haloArray[count++] = cz + (flat ? 0 : b.r[2] * u + b.u[2] * v) * r;
        haloArray[count++] = u;
        haloArray[count++] = v;
        haloArray[count++] = alpha;
      }
    }
    for (const light of glows) {
      const dx = light.x - x,
        dy = light.y - y,
        dz = light.z - z;
      if (dx * dx + dy * dy + dz * dz > 1024 || dx * b.f[0] + dy * b.f[1] + dz * b.f[2] < 0) continue;
      const pulse = .90 + .10 * Math.sin(t * 1.1 + light.x);
      if (light.rift) add(light.x, light.y, light.z + Math.sign(z - light.z) * .04, light.r, light.a * pulse * .70, true);else add(light.x - b.f[0] * .32, light.y - b.f[1] * .32, light.z - b.f[2] * .32, light.r, light.a * pulse);
      if (light.rift) {
        for (let i = 0; i < 16; i++) {
          const a = i * TAU / 16 + t * .31;
          add(light.x + Math.cos(a) * 1.62, light.y + Math.sin(a) * 1.96, light.z + .35, .105 + .055 * Math.sin(t + i), 1.3);
        }
      }
    }
    if (settings.quality >= 1) {
      for (let i = 0; i < 54; i++) {
        const ax = 22 + texHash(i, 97, 5) * 21 + .4 * Math.sin(i + t * .45);
        const az = 29 + texHash(i, 74, 14) * 19 + .32 * Math.cos(i + t * .42);
        const ay = height(Math.floor(22 + texHash(i, 97, 5) * 21), Math.floor(29 + texHash(i, 74, 14) * 19)) + 1.68 + texHash(i, 83, 9) * 1.6 + .43 * Math.cos(t * .64 + i);
        const d2 = (ax - x) ** 2 + (ay - y) ** 2 + (az - z) ** 2;
        if (d2 < 4 || d2 > 500) continue;
        const pulse = .46 + .44 * Math.sin(i + t * 1.39);
        add(ax, ay, az, .059, -pulse * 1.9);
        add(ax, ay, az, .19, -pulse * .23);
      }
    }
    if (!count) return;
    gl.useProgram(glow);
    gl.uniformMatrix4fv(gu, false, matrix);
    gl.bindBuffer(gl.ARRAY_BUFFER, glowBuf);
    gl.bufferData(gl.ARRAY_BUFFER, haloArray.subarray(0, count), gl.DYNAMIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(ga[i]);
      gl.vertexAttribPointer(ga[i], 3 - i, gl.FLOAT, false, 24, i === 0 ? 0 : i === 1 ? 12 : 20);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, count / 6);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    for (const a of ga) gl.disableVertexAttribArray(a);
    gl.useProgram(prog);
  }
  let fpsSince = 0,
    framesShown = 0;
  function countFrame(now) {
    if (mode !== 'play' || !settings.showFps) {
      if (fpsSince) {
        $('fps').textContent = '';
        fpsSince = framesShown = 0;
      }
      return;
    }
    if (!fpsSince) {
      fpsSince = now;
      framesShown = 0;
      return;
    }
    framesShown++;
    if (now - fpsSince >= 1000) {
      $('fps').textContent = Math.round(1000 * framesShown / (now - fpsSince)) + ' FPS';
      framesShown = 0;
      fpsSince = now;
    }
  }
  let resolution = 1,
    avgFrame = 16.67,
    lastRender = -Infinity,
    lastMode = '',
    sampleCount = 0,
    prevQuality = settings.quality;
  function frameBudget(now, dt) {
    if (prevQuality !== settings.quality) {
      resolution = 1;
      sampleCount = 0;
      prevQuality = settings.quality;
    }
    if (mode === 'play' && dt > 0 && dt <= .1) {
      avgFrame += (dt * 1000 - avgFrame) * .055;
      if (++sampleCount >= 60) {
        if (avgFrame > 23) resolution = Math.max(.68, resolution - .1);
        else if (avgFrame < 18) resolution = Math.min(1, resolution + .04);
        sampleCount = 0;
      }
    }
    // 30 Hz for the moving panorama and 15 for modal screens. Simulation is independent.
    const interval = mode === 'play' ? 13 : mode === 'menu' ? 30 : 62;
    if (mode === lastMode && now - lastRender < interval) return false;
    lastMode = mode;
    lastRender = now;
    return true;
  }
  let screenDirty = true,
    aspectCache = 0;
  if (typeof ResizeObserver === 'function') {
    const viewportObserver = new ResizeObserver(() => {
      screenDirty = true;
    });
    viewportObserver.observe(canvas);
  }

  // iOS can reclaim graphics memory from a tab in the background. Reload only after
  // the context returns and the current world has been written successfully.
  canvas.addEventListener?.('webglcontextlost', event => {
    event.preventDefault();
    contextLost = true;
    if (mode === 'play') show('menu');
    $('error').textContent = 'Восстанавливаем графику…';
    $('error').classList.remove('hidden');
  });
  canvas.addEventListener?.('webglcontextrestored', () => {
    if (!existed || save()) window.location.reload();
    else $('error').textContent = 'Не удалось сохранить мир. Освободи место в браузере перед перезагрузкой.';
  });
  window.addEventListener('resize', () => {
    screenDirty = true;
  });
  window.addEventListener('orientationchange', () => {
    screenDirty = true;
  });
  function resize() {
    const density = Math.min(2, devicePixelRatio || 1) * settings.quality * resolution;
    if (!screenDirty && aspectCache === density) return;
    const w = Math.max(1, canvas.clientWidth),
      h = Math.max(1, canvas.clientHeight);
    const maxArea = settings.quality > 1 ? 1900000 : settings.quality < 1 ? 540000 : 1150000;
    const d = Math.min(density, Math.sqrt(maxArea / (w * h)));
    const width = Math.max(1, Math.floor(w * d)),
      height = Math.max(1, Math.floor(h * d));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    aspectCache = density;
    screenDirty = false;
  }
  function drawTerrain(camera, x, y, z, aspect) {
    const halfH = .57735027 * aspect;
    const sideScale = Math.sqrt(1 + halfH * halfH);
    const farDetail = settings.quality < 1 ? 11 : settings.quality > 1 ? 27 : 18;
    for (const section of chunks) {
      const dx = section.x + 4 - x,
        dz = section.z + 4 - z;
      // A conservative sphere encloses the section including tree tips and grass.
      const top = section.top + 4,
        dy = top * .5 - y,
        rad = Math.sqrt(50 + top * top * .25);
      const depth = dx * camera.f[0] + dy * camera.f[1] + dz * camera.f[2];
      if (depth < -rad) continue;
      if (Math.abs(dx * camera.r[0] + dz * camera.r[2]) > depth * halfH + rad * sideScale) continue;
      if (Math.abs(dx * camera.u[0] + dy * camera.u[1] + dz * camera.u[2]) > depth * .57735 + rad * 1.155) continue;
      mesh(section.terrain, section.count);
      if (section.fine && dx * dx + dz * dz < farDetail * farDetail) mesh(section.detail, section.fine);
    }
    mesh(horizonBuf, horizonCount);
  }
  function render() {
    resize();
    const aspect = canvas.width / canvas.height,
      t = performance.now() * .001 % 4096;
    const menu = mode === 'menu' || mode === 'settings' || mode === 'confirm';
    const x = menu ? 31.8 + Math.sin(t * .09) * .15 : p.x;
    const y = menu ? Math.max(height(32, 30) + 3.6, height(30, 41) + 3.1) : viewY;
    const z = menu ? 42.6 : p.z;
    const ya = menu ? .067 - Math.atan(aspect * .196) + .018 * Math.sin(t * .1) : p.yaw;
    const pi = menu ? .002 : p.pitch;
    const b = basis(ya, pi),
      matrix = vp(x, y, z, ya, pi, aspect);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, atlasTex);
    gl.uniform1i(uniforms.uAtlas, 0);
    gl.uniform1f(uniforms.uTime, t);
    gl.uniform1f(uniforms.uModel, 0);
    gl.uniformMatrix4fv(uniforms.uVP, false, matrix);
    gl.uniform3f(uniforms.uEye, x, y, z);
    gl.uniform3f(uniforms.uFog, .54, .49, .73);
    drawTerrain(b, x, y, z, aspect);
    // Fill only the sky pixels that weren't already covered by opaque geometry.
    gl.depthFunc(gl.LEQUAL);
    gl.useProgram(sky);
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuffer);
    gl.enableVertexAttribArray(skyPos);
    gl.vertexAttribPointer(skyPos, 2, gl.FLOAT, false, 0, 0);
    gl.uniform3fv(su.uRight, b.r);
    gl.uniform3fv(su.uUp, b.u);
    gl.uniform3fv(su.uForward, b.f);
    gl.uniform1f(su.uAspect, aspect);
    gl.uniform1f(su.uTime, t);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(skyPos);
    gl.depthFunc(gl.LESS);
    gl.useProgram(prog);
    renderGlows(b, matrix, x, y, z, t);
    if (mode === 'play') {
      drawFragments();
      if (target) outline(target);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const bob = Math.sin(walkTime) * .016 * walkAmount;
      // Two phases keep the grip stable while the tip arcs into the reticle.
      const strike = Math.sin(swing * Math.PI),
        windup = Math.sin(swing * Math.PI * 2);
      const roll = .35 * strike + .21 * windup,
        pitch = -.35 * strike - .10 * windup;
      const c = Math.cos(roll),
        s = Math.sin(roll),
        ca = Math.cos(pitch),
        sa = Math.sin(pitch);
      const scale = .64 * Math.min(1, aspect / 1.82);
      const xx = Math.min(.73, .272 * aspect) + Math.sin(walkTime * .5) * .021 * walkAmount;
      const transform = [scale * c, scale * s, 0, 0, -scale * s * ca, scale * c * ca, scale * sa, 0, scale * s * sa, -scale * c * sa, scale * ca, 0, xx * (1 - strike) + .547 * scale * strike - .02 * windup, (-.467 + bob) * (1 - strike) - .119 * scale * strike - .022 * windup, -1.02 - .07 * strike, 1];
      gl.uniform1f(uniforms.uModel, 1);
      gl.uniformMatrix4fv(uniforms.uVP, false, mul(projection(aspect, 70), transform));
      gl.uniform3f(uniforms.uEye, 0, 0, 0);
      mesh(handBuf, handCount);
    }
  }
  function ray() {
    // Cross one cell face at a time, keeping an adjacent placement cell even at corners.
    const cp = Math.cos(p.pitch),
      dx = Math.sin(p.yaw) * cp,
      dy = Math.sin(p.pitch),
      dz = -Math.cos(p.yaw) * cp;
    let x = Math.floor(p.x),
      y = Math.floor(viewY),
      z = Math.floor(p.z);
    const sx = Math.sign(dx),
      sy = Math.sign(dy),
      sz = Math.sign(dz);
    const ix = Math.abs(1 / dx),
      iy = Math.abs(1 / dy),
      iz = Math.abs(1 / dz);
    let tx = sx ? (x + (sx > 0 ? 1 : 0) - p.x) / dx : Infinity;
    let ty = sy ? (y + (sy > 0 ? 1 : 0) - viewY) / dy : Infinity;
    let tz = sz ? (z + (sz > 0 ? 1 : 0) - p.z) / dz : Infinity;
    let face = -1;
    for (let n = 0; n < 16; n++) {
      const id = get(x, y, z);
      if (id) {
        const prev = face === 0 ? [x - sx, y, z] : face === 1 ? [x, y - sy, z] : face === 2 ? [x, y, z - sz] : null;
        return {
          id,
          q: [x, y, z],
          prev
        };
      }
      if (Math.min(tx, ty, tz) > 5.7) break;
      if (tx <= ty && tx <= tz) {
        x += sx;
        tx += ix;
        face = 0;
      } else if (ty <= tz) {
        y += sy;
        ty += iy;
        face = 1;
      } else {
        z += sz;
        tz += iz;
        face = 2;
      }
    }
    return null;
  }
  let noticeTimer,
    tipTimer,
    warnedAboutSave = false;
  function notice(message) {
    const node = $('notice');
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => node.classList.remove('show'), 1350);
  }
  function checkpoint() {
    if (!existed) return;
    if (save()) {
      warnedAboutSave = false;
      return;
    }
    if (mode === 'play' && !warnedAboutSave) {
      notice('Не удалось сохранить мир на устройстве');
      warnedAboutSave = true;
    }
  }
  function mine() {
    if (mode !== 'play') return;
    const hit = ray();
    if (!hit) {
      notice('Подойди ближе к блоку');
      return;
    }
    const [x, y, z] = hit.q;
    if (y === 0 || !within(x, y, z)) {
      notice('Основание мира');
      return;
    }
    swing = 1;
    burst(x, y, z, hit.id);
    set(x, y, z, 0, true);
    inv[hit.id] = (inv[hit.id] || 0) + 1;
    rebuild(x, y, z);
    updateSlots();
    notice('+1 · ' + types[hit.id].name);
    checkpoint();
  }
  function place() {
    if (mode !== 'play') return;
    const hit = ray(),
      id = hot[selected];
    if (!hit?.prev) {
      notice('Выбери поверхность');
      return;
    }
    if (!inv[id]) {
      notice('Нет материала');
      return;
    }
    const [x, y, z] = hit.prev;
    if (!within(x, y, z)) {
      notice('Граница мира');
      return;
    }
    if (get(x, y, z)) return;
    set(x, y, z, id);
    if (intersects(p.x, p.y, p.z)) {
      set(x, y, z, 0);
      notice('Здесь стоит персонаж');
      return;
    }
    swing = 1;
    set(x, y, z, id, true);
    inv[id]--;
    rebuild(x, y, z);
    updateSlots();
    checkpoint();
  }
  function choose(i) {
    if (i < 0 || i >= hot.length) return;
    selected = i;
    updateSlots();
    checkpoint();
  }
  const slots = [];
  function updateSlots() {
    const h = $('hotbar');
    hot.forEach((id, i) => {
      const count = inv[id] || 0,
        active = i === selected;
      let slot = slots[i];
      if (!slot) {
        const b = document.createElement('button');
        b.setAttribute('data-material', id);
        b.onclick = () => choose(i);
        h.append(b);
        slot = slots[i] = {
          b
        };
      }
      const b = slot.b;
      if (slot.count !== count) {
        slot.count = count;
        b.setAttribute('aria-label', types[id].name + ' ' + count);
        b.innerHTML = '<span class="gem" style="background:' + types[id].hex + '"></span><span class="count">' + count + '</span>';
      }
      b.setAttribute('aria-pressed', String(active));
      b.className = 'slot' + (active ? ' active' : '') + (!count ? ' empty' : '');
    });
  }
  function inventory() {
    const list = $('items');
    list.replaceChildren();
    for (let id = 1; id < types.length; id++) {
      const b = document.createElement('button'),
        i = hot.indexOf(id);
      b.className = 'item' + (hot[selected] === id ? ' selected' : '');
      b.setAttribute('data-material', id);
      b.innerHTML = '<span class="gem" style="background:' + types[id].hex + '"></span>' + types[id].name + '<span>' + (inv[id] || 0) + '</span>';
      if (i < 0) b.disabled = true;else {
        b.setAttribute('aria-pressed', String(i === selected));
        b.onclick = () => {
          choose(i);
          inventory();
        };
      }
      list.append(b);
    }
    $('eat').disabled = !inv[7] || p.food >= 100;
  }
  $('eat').onclick = () => {
    if (inv[7] && p.food < 100) {
      inv[7]--;
      p.food = Math.min(100, p.food + 25);
      p.health = Math.min(100, p.health + 5);
      checkpoint();
      inventory();
    }
  };
  const keys = new Set(),
    joystick = $('joystick');
  const joy = {
    x: 0,
    y: 0,
    id: null,
    centerX: 0,
    centerY: 0,
    radius: 1
  };
  let look = null,
    held = null,
    jumpWindow = 0,
    groundGrace = 0;
  function resetJoy() {
    joy.x = joy.y = 0;
    joy.id = null;
    $('stick').style.transform = '';
  }
  function clearControls() {
    keys.clear();
    resetJoy();
    held = look = null;
    walkAmount = jumpWindow = groundGrace = 0;
  }
  function show(next) {
    const old = mode;
    clearControls();
    if (old === 'play' && next !== 'play') checkpoint();
    mode = next;
    for (const [id, m] of [['menu', 'menu'], ['settingsPanel', 'settings'], ['confirmPanel', 'confirm'], ['inventoryPanel', 'inventory'], ['hud', 'play']]) {
      $(id).classList.toggle('hidden', m !== next);
    }
    if (next === 'menu') {
      $('start').textContent = existed ? 'Продолжить' : 'Начать игру';
      if (existed) $('slotLink').classList.remove('hidden');
    }
    if (next === 'play') {
      existed = true;
      viewY = p.y + EYE;
      swing = 0;
      last = performance.now();
      saveElapsed = 0;
      checkpoint();
      updateSlots();
      updateHUD();
      clearTimeout(tipTimer);
      $('tip').style.opacity = old === 'inventory' ? '0' : '1';
      tipTimer = setTimeout(() => $('tip').style.opacity = '0', 5500);
    }
    if (next === 'inventory') inventory();
  }
  $('start').onclick = () => show('play');
  $('newWorld').onclick = () => {
    if (existed) show('confirm');
    else newWorld();
  };
  $('confirmNew').onclick = newWorld;
  $('cancelNew').onclick = () => show('menu');
  function newWorld() {
    fragments.length = 0;
    reset(Math.floor(Math.random() * 2000000000));
    rebuild();
    show('play');
  }
  $('settings').onclick = () => show('settings');
  $('settingsBack').onclick = () => show('menu');
  $('sensitivity').oninput = e => {
    settings.sense = +e.target.value;
    $('sensValue').textContent = settings.sense + '%';
    saveCfg();
  };
  $('quality').onchange = e => {
    settings.quality = +e.target.value;
    saveCfg();
  };
  function saveCfg() {
    try {
      localStorage.setItem(CFG, JSON.stringify(settings));
    } catch {}
  }
  $('pause').onclick = () => show('menu');
  $('bag').onclick = () => show('inventory');
  $('closeBag').onclick = () => show('play');
  function capture(node, e) {
    e.preventDefault?.();
    try {
      node.setPointerCapture(e.pointerId);
    } catch {}
  }
  function bindRelease(node, fn) {
    node.onpointerup = node.onpointercancel = node.onlostpointercapture = fn;
    node.oncontextmenu = e => e.preventDefault();
  }
  function moveJoy(e) {
    if (joy.id !== e.pointerId) return;
    const dx = e.clientX - joy.centerX,
      dy = e.clientY - joy.centerY;
    const distance = Math.hypot(dx, dy),
      capped = Math.min(1, distance / joy.radius);
    const strength = Math.max(0, (capped - .12) / .88);
    joy.x = dx * strength / (distance || 1);
    joy.y = dy * strength / (distance || 1);
    const scale = joy.radius * capped / (distance || 1);
    $('stick').style.transform = 'translate(' + dx * scale + 'px,' + dy * scale + 'px)';
  }
  joystick.onpointerdown = e => {
    if (mode !== 'play' || joy.id !== null || e.button > 0) return;
    capture(joystick, e);
    const r = joystick.getBoundingClientRect();
    joy.id = e.pointerId;
    joy.centerX = r.left + r.width / 2;
    joy.centerY = r.top + r.height / 2;
    joy.radius = Math.max(1, r.width * .31);
    moveJoy(e);
  };
  joystick.onpointermove = moveJoy;
  bindRelease(joystick, e => {
    if (joy.id === e.pointerId) resetJoy();
  });
  function startLook(e) {
    if (!look) look = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY
    };
  }
  function moveLook(e) {
    if (mode !== 'play' || look?.id !== e.pointerId) return;
    const dx = e.clientX - look.x,
      dy = e.clientY - look.y;
    look.x = e.clientX;
    look.y = e.clientY;
    const sensitivity = .0042 * settings.sense / 100;
    p.yaw = (p.yaw + dx * sensitivity) % (Math.PI * 2);
    p.pitch = Math.max(-1.45, Math.min(1.45, p.pitch - dy * sensitivity));
  }
  function releaseLook(e) {
    if (look?.id === e.pointerId) look = null;
    if (held?.id === e.pointerId) held = null;
  }
  canvas.onpointerdown = e => {
    if (mode !== 'play' || look || e.button > 0) return;
    capture(canvas, e);
    startLook(e);
  };
  canvas.onpointermove = moveLook;
  bindRelease(canvas, releaseLook);

  // Pointer-down acts immediately. Native clicks are only used by keyboard/accessibility.
  function bindAction(id, fn, repeatable) {
    const node = $(id);
    node.onpointerdown = e => {
      if (mode !== 'play' || e.button > 0 || repeatable && held) return;
      capture(node, e);
      startLook(e);
      if (repeatable) held = {
        id: e.pointerId,
        fn,
        next: performance.now() + 420
      };
      fn();
    };
    node.onpointermove = moveLook;
    bindRelease(node, releaseLook);
    node.onclick = e => {
      if (!e || !e.detail && !e.pointerType) fn();
    };
  }
  bindAction('mine', mine, true);
  bindAction('place', place, true);
  bindAction('jump', jump, false);
  function keyName(e) {
    if (/^Key[WASDEQI]$/.test(e.code)) return e.code.slice(3).toLowerCase();
    return e.key.toLowerCase();
  }
  window.addEventListener('keydown', e => {
    if (e.metaKey || e.altKey || e.ctrlKey) return;
    const k = keyName(e);
    if (k === 'escape') {
      if (e.repeat) return;
      if (mode === 'inventory') show('play');else if (mode === 'play' || mode === 'settings' || mode === 'confirm') show('menu');else if (mode === 'menu') show('play');
      return;
    }
    if (mode === 'inventory' && k === 'i' && !e.repeat) {
      show('play');
      return;
    }
    if (mode !== 'play') return;
    if (![' ', 'w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'e', 'q', 'i'].includes(k) && !/^[1-6]$/.test(k)) return;
    e.preventDefault();
    keys.add(k);
    if (e.repeat) return;
    if (k === ' ') jump();
    if (k === 'e') mine();
    if (k === 'q') place();
    if (k === 'i') show('inventory');
    if (/^[1-6]$/.test(k)) choose(+k - 1);
  });
  window.addEventListener('keyup', e => keys.delete(keyName(e)));
  function suspend() {
    if (mode === 'play') show('menu');else {
      clearControls();
      checkpoint();
    }
  }
  window.addEventListener('blur', suspend);
  window.addEventListener('pagehide', suspend);
  window.addEventListener('orientationchange', clearControls);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) suspend();else last = performance.now();
  });
  function jump() {
    if (mode === 'play') jumpWindow = .115;
  }
  function grounded() {
    return p.vy <= 0 && intersects(p.x, p.y - .012, p.z);
  }
  function slide(axis, d, allowStep) {
    if (!d) return false;
    const x = p.x + (axis === 'x' ? d : 0),
      z = p.z + (axis === 'z' ? d : 0);
    if (!intersects(x, p.y, z)) {
      p[axis] += d;
      return false;
    }
    // A step must have a landing, clearance above the current cell, and a clear destination.
    const ledge = Math.round(p.y) + 1;
    if (allowStep && Math.abs(ledge - 1 - p.y) < .022 && !intersects(p.x, ledge, p.z) && !intersects(x, ledge, z) && intersects(x, ledge - .015, z)) {
      p.y = ledge;
      p[axis] += d;
      return true;
    }
    // Slide to the contact plane, avoiding a hovering gap along walls.
    const front = p[axis] + Math.sign(d) * R;
    const edge = d > 0 ? Math.floor(front) + 1 : Math.floor(front);
    const end = edge - Math.sign(d) * (R + .0001);
    if ((end - p[axis]) * d > 0 && Math.abs(end - p[axis]) < Math.abs(d)) p[axis] = end;
    return false;
  }
  function simulate(dt) {
    let x = joy.x + Number(keys.has('d')) - Number(keys.has('a'));
    let z = -joy.y + Number(keys.has('w')) - Number(keys.has('s'));
    const length = Math.hypot(x, z);
    if (length > 1) {
      x /= length;
      z /= length;
    }
    p.yaw += dt * 1.8 * (Number(keys.has('arrowright')) - Number(keys.has('arrowleft')));
    p.pitch = Math.max(-1.45, Math.min(1.45, p.pitch + dt * (Number(keys.has('arrowup')) - Number(keys.has('arrowdown')))));
    p.ground = grounded();
    if (p.ground) groundGrace = .082;else groundGrace = Math.max(0, groundGrace - dt);
    if (jumpWindow > 0 && groundGrace > 0) {
      p.vy = 6.2;
      jumpWindow = groundGrace = 0;
      p.ground = false;
    }
    jumpWindow = Math.max(0, jumpWindow - dt);
    const sprint = Math.min(1, Math.max(0, (length - .81) / .16));
    const speed = p.food < 15 ? 3.2 : 3.9 + sprint * 1.1;
    const sx = Math.sin(p.yaw),
      cz = Math.cos(p.yaw);
    const dx = (cz * x + sx * z) * speed * dt,
      dz = (sx * x - cz * z) * speed * dt;
    const startX = p.x,
      startZ = p.z;
    const stepped = slide('x', dx, p.ground);
    slide('z', dz, p.ground && !stepped && grounded());
    p.vy = Math.max(-35, p.vy - 17 * dt);
    const y = p.y + p.vy * dt;
    if (intersects(p.x, y + Math.sign(p.vy) * .00501, p.z)) {
      if (p.vy < 0) {
        p.y = Math.round(y);
        p.ground = true;
        if (p.vy < -10) p.health = Math.max(0, p.health - (-p.vy - 9) * 3);
      } else {
        p.y = Math.round(y + BODY) - BODY;
        p.ground = false;
      }
      p.vy = 0;
    } else {
      p.y = y;
      p.ground = false;
    }
    const motion = Math.min(1, Math.hypot(p.x - startX, p.z - startZ) / (dt * speed));
    if (motion > .08) p.food = Math.max(0, p.food - dt * .032);
    if (p.health <= 0) {
      p.x = 32.5;
      p.z = 45.5;
      p.y = surface(32, 45) + .03;
      p.vy = 0;
      p.ground = false;
      p.health = 100;
      p.food = 60;
      viewY = p.y + EYE;
      clearControls();
      notice('Ты вернулся к месту пробуждения');
      checkpoint();
    }
    if (p.food > 80) p.health = Math.min(100, p.health + dt * .16);
    if (p.food === 0 && p.health > 20) p.health = Math.max(20, p.health - dt * .15);
    walkAmount += ((p.ground ? motion : 0) - walkAmount) * (1 - Math.exp(-11 * dt));
    walkTime += dt * 9 * walkAmount;
    swing = Math.max(0, swing - dt * 3.1);
    // Smooth stairs without leaving the head inside terrain or a low ceiling.
    const eye = p.y + EYE;
    viewY = Math.max(eye - .9, Math.min(p.y + BODY - .04, eye + (viewY - eye) * Math.exp(-18 * dt)));
  }
  let targetId = -1,
    lastHealth = -1,
    lastFood = -1,
    quietBars;
  function updateHUD() {
    target = ray();
    const id = target?.id || 0;
    if (id !== targetId) {
      targetId = id;
      $('targetName').textContent = id ? types[id].name : '';
      $('reticle').classList.toggle('has-target', !!id);
    }
    const hp = Math.round(p.health * 10) / 10,
      food = Math.round(p.food * 10) / 10;
    if (hp !== lastHealth) {
      $('health').style.width = hp + '%';
      lastHealth = hp;
    }
    if (food !== lastFood) {
      $('food').style.width = food + '%';
      lastFood = food;
    }
    const quiet = hp >= 99.8 && food >= 99.8;
    if (quiet !== quietBars) {
      $('bars').classList.toggle('quiet', quiet);
      quietBars = quiet;
    }
  }
  let last = performance.now(),
    saveElapsed = 0;
  function frame(now) {
    const dt = Math.max(0, Math.min(.1, (now - last) / 1000));
    last = now;
    if (!document.hidden && !contextLost) {
      if (mode === 'play') {
        // Substeps keep fast falls and corner contact stable on slow frames.
        const steps = Math.ceil(dt * 100);
        for (let i = 0; i < steps; i++) simulate(dt / steps);
        if (held && now >= held.next) {
          held.next = now + 290;
          held.fn();
        }
        updateHUD();
        saveElapsed += dt;
        if (saveElapsed > 8) {
          saveElapsed = 0;
          checkpoint();
        }
      }
      if (frameBudget(now, dt)) {
        render();
        countFrame(now);
      }
    }
    requestAnimationFrame(frame);
  }
  updateSlots();
  requestAnimationFrame(frame);
})();
