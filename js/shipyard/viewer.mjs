const sourceVert=`#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec2 uv;
layout(location=3) in float ao;
uniform mat3 basis;
uniform vec2 scale,offset;
out vec3 N;
out vec2 st;
out float openness;
void main(){
 vec3 p=basis*position;
 gl_Position=vec4(p.xy*scale+offset, -p.z,1.);
 N=basis*normal;st=uv;openness=ao;
}`;
const sourceFrag=`#version 300 es
precision highp float;
in vec3 N;
in vec2 st;
in float openness;
uniform sampler2D col,glow;
uniform float alpha,lit,shine;
uniform bool clay;
uniform vec3 tint;
out vec4 outColor;
void main(){
 vec3 n=normalize(N);
 if(n.z<0.) n=-n;
 vec3 eye=vec3(0.,0.,1.);
 vec3 key=normalize(vec3(-.6,.9,.49));
 vec3 rim=normalize(vec3(.64,.58,-.52));
 float fres=pow(max(1.-n.z,0.),3.);
 float ao=mix(.37,1.,openness);
 vec4 texel=texture(col,st);
 vec3 base=clay ? vec3(.27,.327,.4) : pow(max(texel.rgb,vec3(0.)),vec3(2.2))*mix(vec3(1.),tint,.8);
 vec3 illum=vec3(.17,.24,.35)*(.85+.28*n.y);
 illum+=max(dot(n,key),0.)*vec3(1.43,1.19,.89);
 illum+=max(dot(n,rim),0.)*vec3(.54,.91,1.72);
 illum+=max(dot(n,normalize(vec3(.84,.12,.43))),0.)*vec3(.26,.39,.61);
 illum+=max(dot(n,normalize(vec3(-.1,-.93,.11))),0.)*vec3(.1,.14,.26);
 float spec=pow(max(dot(n,normalize(eye+key)),0.),27.);
 float edge=pow(max(dot(n,normalize(eye+rim)),0.),25.);
 vec3 c=ao*(base*illum+spec*vec3(.18,.15,.11)+edge*vec3(.1,.23,.47)+fres*vec3(.045,.07,.11));
 if(!clay)c+=pow(texture(glow,st).rgb,vec3(2.2))*lit+base*shine;
 c*=vec3(.62,.60,.59);
 c=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
 outColor=vec4(pow(c,vec3(1./2.2)),clay?1.:(alpha<1.?alpha*texel.a:1.));
}`;

const angles = {
  archon: [39, 25], 'asteroid-miner': [39, 18], dunkirk: [33, 22],
  invincible: [32, 18], bustard: [33, 23], barge: [29, 19],
  'starfliers-explorer': [33, 22], 'civilian-cruiser': [36, 20], halberd: [30, 22]
};
const poses = [null, [0, 0], [0, 90], [90, 0], [-90, 0]];
const rad = Math.PI / 180;

function decode(base64, Type) {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Type(bytes.buffer);
}

async function fetchHull(key, signal) {
  const response = await fetch(`./assets/shipyard/${key}.json.gz`, { signal });
  if (!response.ok) throw Error('Hull unavailable');
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Some hosts serve the file with Content-Encoding: gzip, others as a binary file.
  const compressed = bytes[0] === 31 && bytes[1] === 139;
  const content = compressed ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')) : bytes;
  const model = await new Response(content).json();
  if (model.schema !== 1 || model.key !== key) throw Error('Unexpected hull');
  signal.throwIfAborted();
  const maps = await Promise.all(model.textures.map(async data => {
    const image = new Image();
    image.src = 'data:image/webp;base64,' + data;
    await image.decode();
    return image;
  }));
  signal.throwIfAborted();
  return { maps, groups: model.groups, vert: decode(model.vertices, Int16Array), idx: decode(model.indices, Uint16Array) };
}

function setup(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, sourceVert], [gl.FRAGMENT_SHADER, sourceFrag]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const uniform = {};
  for (const name of ['basis', 'scale', 'offset', 'col', 'glow', 'alpha', 'lit', 'shine', 'clay', 'tint']) {
    uniform[name] = gl.getUniformLocation(program, name);
  }
  gl.uniform1i(uniform.col, 0);
  gl.uniform1i(uniform.glow, 1);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  // 20-byte web vertex: UV (f32), position + ambient occlusion (snorm16), normal (snorm8), pad.
  const fields = [[3, gl.SHORT, 8], [3, gl.BYTE, 16], [2, gl.FLOAT, 0], [1, gl.SHORT, 14]];
  fields.forEach(([size, type, offset], location) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, type, type !== gl.FLOAT, 20, offset);
  });
  const black = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, black);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.clearColor(0, 0, 0, 0);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return { uniform, black };
}

function upload(gl, image) {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  const an = gl.getExtension('EXT_texture_filter_anisotropic');
  if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  return texture;
}

// Orthographic camera. Refit the projected hull on rotation, keeping manual zoom and pan.
function project(gl, uniform, vert, w, h, yaw, pitch, zoom, pan) {
  const ca = Math.cos(yaw), sa = Math.sin(yaw), ch = Math.cos(pitch), sh = Math.sin(pitch);
  const R = [-sa, ca*sh, -ca*ch, -ca, -sa*sh, sa*ch, 0, ch, sh];
  let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity;
  for (let j = 4; j < vert.length; j += 10) {
    const x = (vert[j]*R[0] + vert[j+1]*R[3]) / 32767;
    const y = (vert[j]*R[1] + vert[j+1]*R[4] + vert[j+2]*R[7]) / 32767;
    left = Math.min(left, x);
    right = Math.max(right, x);
    bottom = Math.min(bottom, y);
    top = Math.max(top, y);
  }
  const px = zoom * Math.min(1.8*w/(right-left), 1.81*h/(top-bottom));
  const dx=-(right+left)*.5*px/w+pan[0], dy=-(top+bottom)*.5*px/h+pan[1];
  if (gl) {
    gl.uniformMatrix3fv(uniform.basis, false, R);
    gl.uniform2f(uniform.scale, px/w, px/h);
    gl.uniform2f(uniform.offset, dx, dy);
  }
  return { R, px, dx, dy, w, h };
}

export function createViewer(stage, onLost, projected) {
  const canvas = stage.querySelector('canvas');
  const vp = stage.querySelector('.yard-viewport');
  const action = key => stage.querySelector(`[data-yard-action="${key}"]`);
  const presets = stage.querySelectorAll('[data-yard-pose]');
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
  let cpu;
  let resources, view, queued = false;
  let yaw = 0, pitch = 0, zoom = 1, clay = false, pan = [0, 0];
  const fingers = new Map();

  async function load(key, signal) {
    const { maps, groups, vert, idx } = await fetchHull(key, signal);
    signal.throwIfAborted();
    if (gl) {
      if (gl.isContextLost()) throw Error('WebGL interrupted');
      resources ??= setup(gl);
      view?.textures.forEach(texture => gl.deleteTexture(texture));
      gl.bufferData(gl.ARRAY_BUFFER, vert, gl.STATIC_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      view = { key, vert, groups, textures: maps.map(image => upload(gl, image)) };
      if (gl.getError() !== gl.NO_ERROR) throw Error('Model upload failed');
    } else {
      cpu ??= await import('./software.mjs');
      signal.throwIfAborted();
      view = cpu.prepare(key,vert,idx,groups,maps);
    }
    fingers.clear();
    pose(0);
  }

  function draw() {
    if (!view || canvas.hidden || !vp.clientWidth || !vp.clientHeight || gl?.isContextLost()) return;
    const { uniform, black } = resources || {};
    const dpi = Math.min(gl ? 2 : 1.5, window.devicePixelRatio || 1, (gl?2400:1300) / Math.max(vp.clientWidth, vp.clientHeight));
    const w = Math.round(vp.clientWidth*dpi), h = Math.round(vp.clientHeight*dpi);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const camera=project(gl, uniform, view.vert, w, h, yaw, pitch, zoom, pan);
    projected(camera);
    if(!gl) return cpu.paint(canvas,view,camera,clay);
    gl.viewport(0, 0, w, h);
    gl.uniform1i(uniform.clay, clay ? 1 : 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // Groups are sorted opaque first, with glass drawn last.
    for (const { start, count, base, light, color, emission, opacity } of view.groups) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, view.textures[base]);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, view.textures[light] || black);
      gl.uniform3fv(uniform.tint, color);
      gl.uniform1f(uniform.alpha, opacity);
      gl.uniform1f(uniform.lit, light < 0 ? 0 : 1.6);
      gl.uniform1f(uniform.shine, light < 0 ? emission*.75 : 0);
      if (opacity < 1 && !clay) {
        gl.enable(gl.BLEND);
        gl.depthMask(false);
      }
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, start*2);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  function repaint() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; draw(); });
  }
  function setMode(mode) {
    clay = mode;
    action('paint').setAttribute('aria-pressed', String(!clay));
    action('clay').setAttribute('aria-pressed', String(clay));
    repaint();
  }
  function limitPan() {
    const limit = Math.max(0, zoom - .73);
    pan = pan.map(a => zoom <= 1 ? 0 : Math.min(limit, Math.max(-limit, a)));
  }
  function magnify(next, x = 0, y = 0) {
    const before = zoom;
    zoom = Math.max(.65, Math.min(4, next));
    const k = zoom / before;
    pan = [x+(pan[0]-x)*k, y+(pan[1]-y)*k];
    limitPan();
    action('minus').disabled = zoom <= .65;
    action('plus').disabled = zoom >= 4;
    stage.querySelector('output').textContent = Math.round(zoom*100) + '%';
    repaint();
  }
  function markPose(p) {
    for (const btn of presets) btn.setAttribute('aria-pressed', String(+btn.dataset.yardPose === p));
  }
  function pose(p) {
    if (!view) return;
    markPose(p);
    [yaw, pitch] = (poses[p] || angles[view.key]).map(n => n*rad);
    pan = [0, 0];
    magnify(1);
  }
  function rotate(dx, dy) {
    markPose(-1);
    yaw += dx*rad;
    pitch = Math.max(-Math.PI/2, Math.min(Math.PI/2, pitch+dy*rad));
    repaint();
  }

  action('reset').onclick = () => pose(0);
  action('clay').onclick = () => setMode(true);
  action('paint').onclick = () => setMode(false);
  action('minus').onclick = () => magnify(zoom/1.2);
  action('plus').onclick = () => magnify(zoom*1.2);
  for (const button of presets) button.onclick = () => pose(+button.dataset.yardPose);

  function centered(x, y) {
    const rc = canvas.getBoundingClientRect();
    return [2*(x-rc.left)/rc.width-1, 1-2*(y-rc.top)/rc.height];
  }
  function touchInfo() {
    const [a, b] = fingers.values();
    if (a && b) return [(a.x+b.x)/2, (a.y+b.y)/2, Math.max(1, Math.hypot(a.x-b.x, a.y-b.y))];
    return [a.x, a.y, 1];
  }
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.button !== 2) return;
    canvas.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  canvas.addEventListener('pointermove', e => {
    if (!fingers.has(e.pointerId)) return;
    const [x0, y0, d0] = touchInfo();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [x, y, d] = touchInfo(), dx = x-x0, dy = y-y0;
    if (fingers.size > 1 || e.shiftKey || e.buttons === 2) {
      if (fingers.size > 1) magnify(zoom*d/d0, ...centered(x0, y0));
      pan[0] += 2*dx/canvas.clientWidth;
      pan[1] -= 2*dy/canvas.clientHeight;
      limitPan();
      repaint();
    } else rotate(dx*270/canvas.clientWidth, dy*155/canvas.clientHeight);
  });
  for (const evt of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(evt, e => fingers.delete(e.pointerId));
  }
  canvas.addEventListener('dblclick', () => pose(0));
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', e => {
    if (e.ctrlKey) return;
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 500 : 1);
    magnify(zoom*Math.exp(-Math.max(-200, Math.min(200, delta))*.0018), ...centered(e.clientX, e.clientY));
  }, { passive: false });
  canvas.addEventListener('keydown', e => {
    if (e.metaKey || e.altKey || e.ctrlKey) return;
    const actions = {
      ArrowLeft: () => rotate(-10, 0), ArrowRight: () => rotate(10, 0),
      ArrowUp: () => rotate(0, 10), ArrowDown: () => rotate(0, -10),
      '+': () => magnify(zoom*1.2), '=': () => magnify(zoom*1.2),
      '-': () => magnify(zoom/1.2), '0': () => pose(0), Home: () => pose(0)
    };
    if (Object.hasOwn(actions, e.key)) {
      e.preventDefault();
      actions[e.key]();
    }
  });
  canvas.addEventListener('webglcontextlost', e => {
    e.preventDefault();
    view = resources = null;
    onLost();
  });
  return { load, draw, pose };
}
