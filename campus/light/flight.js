import * as T from "../r1/three.module.js";

// The three position planes hold signed millimetre deltas, split by byte.
// Triangles are stored opaque first, then glass. Per-face colours are sqrt(linear).
export function geometry(data) {
  const [n, solid] = new Uint32Array(data, 0, 2);
  if (!n || n < solid || data.byteLength !== 8 + 39 * n)
    throw Error("机位模型数据不完整");
  const bytes = new Uint8Array(data, 8),
    count = n * 3;
  const pos = new Float32Array(3 * count),
    rgb = new Uint8Array(3 * count);
  for (let j = 0; j < 3; j++) {
    let p = 0,
      b = j * 4 * count;
    for (let i = 0; i < count; i++) {
      p +=
        bytes[b + i] |
        (bytes[b + count + i] << 8) |
        (bytes[b + count * 2 + i] << 16) |
        (bytes[b + count * 3 + i] << 24);
      pos[3 * i + j] = p * 0.001;
    }
    for (let i = 0; i < n; i++) {
      const k = 9 * i + j;
      rgb[k] = rgb[k + 3] = rgb[k + 6] = bytes[36 * n + j * n + i];
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.BufferAttribute(pos, 3));
  g.setAttribute("color", new T.BufferAttribute(rgb, 3, true));
  g.addGroup(0, solid * 3, 0);
  g.addGroup(solid * 3, (n - solid) * 3, 1);
  return g;
}
async function load(group, progress) {
  const ctrl = new AbortController();
  let timeout;
  const arm = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => ctrl.abort(), 35000);
  };
  try {
    arm();
    const response = await fetch("/campus/light/" + group + ".bin", {
      signal: ctrl.signal,
    });
    if (!response.ok) throw Error("HTTP " + response.status);
    const reader = response.body.getReader(),
      chunks = [];
    let bytes = 0,
      last = 0;
    const total = Number(response.headers.get("content-length"));
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      chunks.push(value);
      bytes += value.length;
      if (bytes - last > 80000 || bytes === total) {
        last = bytes;
        progress(
          "轻量三维 · " +
            (bytes / 1e6).toFixed(1) +
            (total ? " / " + (total / 1e6).toFixed(1) : "") +
            " MB",
        );
      }
    }
    progress("正在准备建筑与玻璃");
    const data = new Blob(chunks);
    const magic = new Uint8Array(await data.slice(0, 2).arrayBuffer());
    const stream =
      magic[0] === 31 && magic[1] === 139
        ? data.stream().pipeThrough(new DecompressionStream("gzip"))
        : data.stream();
    return geometry(await new Response(stream).arrayBuffer());
  } finally {
    clearTimeout(timeout);
  }
}
function surface(glass, sunlight) {
  return new T.ShaderMaterial({
    side: T.DoubleSide,
    vertexColors: true,
    transparent: glass,
    depthWrite: !glass,
    forceSinglePass: true,
    uniforms: { ...sunlight, pane: { value: glass ? 1 : 0 } },
    vertexShader: `varying vec3 p;varying vec3 albedo;
      void main(){p=position;albedo=color*color;gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}`,
    fragmentShader: `varying vec3 p;varying vec3 albedo;uniform float pane;
      uniform sampler2D depths;
      uniform mat4 lightSpace;
      float shade(vec3 p){
        vec3 t=(lightSpace*vec4(p,1.)).xyz*.5+.5;
        if(min(t.x,t.y)<.002||max(t.x,t.y)>.998)return 0.;
        float shadow=0.;
        for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){
          shadow+=step(texture2D(depths,t.xy+vec2(float(x),float(y))/2048.).x+.00038,t.z);
        }
        return shadow/9.;
      }
      void main(){
        vec3 n=normalize(cross(dFdx(p),dFdy(p)));
        float sun=max(dot(n,normalize(vec3(-.65,-.38,1.))),0.);
        vec3 c=albedo*(vec3(.49,.53,.61)+.18*n.z+sun*vec3(.84,.74,.57))+.004;
        float sh=shade(p+n*.058);
        c*=mix(vec3(1.07,1.04,.98),vec3(.58,.66,.78),sh);
        float grazing=pow(1.-clamp(dot(n,normalize(cameraPosition-p)),0.,1.),3.);
        if(pane>.5)c=.28*c+vec3(.18,.33,.48);
        c=mix(c,vec3(.78,.85,.93),smoothstep(70.,410.,distance(cameraPosition,p))*.53);
        gl_FragColor=vec4(pow(c,vec3(.454545)),mix(1.,.22+.48*grazing,pane));
      }`,
  });
}
export async function create(canvas, group, progress, reset) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setClearColor(0x95c9ed);
  const [cams, g, places] = await Promise.all([
    fetch("/campus/light/cameras.json").then((r) => r.json()),
    load(group, progress),
    load("places", () => {}),
  ]);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(60, 1, 0.065, 1700);
  const light = new T.OrthographicCamera(-121, 121, 121, -121, 0.1, 610);
  light.position.set(-195, -94, 300);
  light.lookAt(0, 20, 0);
  const mapRT = new T.WebGLRenderTarget(2048, 2048, {
    depthTexture: new T.DepthTexture(2048, 2048),
  });
  const flat = new T.MeshBasicMaterial({ side: T.DoubleSide });
  const mesh = new T.Mesh(g, flat),
    detail = new T.Mesh(places, flat);
  scene.add(mesh, detail);
  g.setDrawRange(0, g.groups[0].count);
  renderer.setRenderTarget(mapRT);
  renderer.render(scene, light);
  renderer.setRenderTarget(null);
  g.setDrawRange(0, Infinity);
  flat.dispose();
  const sun = {
    depths: { value: mapRT.depthTexture },
    lightSpace: {
      value: new T.Matrix4().multiplyMatrices(
        light.projectionMatrix,
        light.matrixWorldInverse,
      ),
    },
  };
  mesh.material = detail.material = [surface(false, sun), surface(true, sun)];
  camera.up.set(0, 0, 1);
  const el = (id) => document.getElementById(id),
    plan = el("plan"),
    toggle = el("mapToggle"),
    look = el("look");
  let yaw,
    pitch,
    drag,
    req = 0,
    prev = 0;
  const keys = new Set(),
    held = (k) => Number(keys.has(k));
  function map() {
    if (plan.hidden) return;
    const c = plan.getContext("2d"),
      p = camera.position;
    const extent = group === "north" ? 260 : 138;
    c.clearRect(0, 0, 300, 220);
    for (const [k, v] of Object.entries(cams)) {
      const x = 150 + ((v.eye[0] - p.x) * 130) / extent,
        y = 110 - ((v.eye[1] - p.y) * 130) / extent;
      c.fillStyle = "#8bc4bc";
      c.fillRect(x - 2, y - 2, 4, 4);
      const name = {
        r803005f: "M 座",
        r802183f: "图书馆",
        r801081b: "红磡站侧",
        ref01: "Z 座",
        mainGate: "A 入口",
      }[k];
      if (name) {
        c.font = "14px sans-serif";
        c.fillStyle = "#fff";
        if (x >= 0 && x < 300 && y >= 0 && y < 219)
          c.fillText(
            name,
            Math.min(235, Math.max(4, x - 16)),
            Math.max(16, y - 10),
          );
      }
    }
    c.save();
    c.translate(150, 110);
    c.rotate(-yaw);
    c.fillStyle = "#ffd67b";
    c.beginPath();
    c.moveTo(10, 0);
    c.lineTo(-6, -5);
    c.lineTo(-6, 5);
    c.fill();
    c.restore();
    c.fillText("N ↑", 258, 22);
  }
  const destinations = {
    r803005f: [12, 59, 32],
    r802085r: [18, 3, 22],
    r802097f: [-10, 19, 13],
    r802162r: [-6, 28.5, 14.8],
  };
  const pinSets = {
    square: ["r803005f", "r802085r", "r802097f"],
    r802097f: ["r803005f", "r802162r"],
    roof: ["r802097f"],
    r803097l: ["r803005f"],
    r803005f: ["r802085r"],
  };
  const pins = Array.from(document.querySelectorAll("[data-stop]"));
  function mark() {
    const visible = pinSets[canvas.dataset.view] || [],
      taken = [];
    for (const pin of pins) {
      const k = pin.dataset.stop;
      pin.hidden = true;
      if (!visible.includes(k)) continue;
      const v = new T.Vector3(...destinations[k]).project(camera);
      const x = ((v.x + 1) * innerWidth) / 2,
        y = ((1 - v.y) * innerHeight) / 2 - 22;
      if (
        v.z > 1 ||
        v.z < 0 ||
        x < 65 ||
        x > innerWidth - (innerWidth < 941 ? 115 : 65) ||
        y < 124 ||
        y > innerHeight * 0.61 ||
        taken.some(([a, b]) => Math.abs(a - x) < 111 && Math.abs(b - y) < 65)
      )
        continue;
      pin.hidden = false;
      pin.style.left = x + "px";
      pin.style.top = y + "px";
      taken.push([x, y]);
    }
  }
  function render() {
    const p = camera.position;
    camera.lookAt(
      p.x + Math.cos(yaw) * Math.cos(pitch),
      p.y + Math.sin(yaw) * Math.cos(pitch),
      p.z + Math.sin(pitch),
    );
    renderer.render(scene, camera);
    map();
    mark();
    el("zone").textContent = p.z.toFixed(1) + " m";
    canvas.dataset.pose = [p.x, p.y, p.z - 1.64, yaw, pitch]
      .map((n) => n.toFixed(4))
      .join(",");
    canvas.dataset.eye = p.z.toFixed(4);
  }
  function resize() {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.7, 2048 / innerWidth));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  }
  function move(t) {
    req = 0;
    const dt = Math.min(0.075, Math.max(0.001, (t - prev) * 0.001));
    prev = t;
    const f = held("KeyW") + held("ArrowUp") - held("KeyS") - held("ArrowDown"),
      r = held("KeyD") - held("KeyA");
    const speed = held("KeyC")
      ? 0.75
      : held("ShiftLeft") || held("ShiftRight")
        ? 24
        : Math.min(33, Math.max(3, camera.position.z - 13));
    const d =
      (dt * speed) / Math.max(1, Math.hypot(f, r, held("KeyE") - held("KeyQ")));
    yaw += (held("ArrowLeft") - held("ArrowRight")) * 1.58 * dt;
    camera.position.x += d * (f * Math.cos(yaw) + r * Math.sin(yaw));
    camera.position.y += d * (f * Math.sin(yaw) - r * Math.cos(yaw));
    camera.position.z += d * (held("KeyE") - held("KeyQ"));
    render();
    if (keys.size) request();
  }
  function request() {
    if (!req) req = requestAnimationFrame(move);
  }
  function place(k) {
    const v = cams[k];
    if (!v) throw Error("机位不存在");
    keys.clear();
    camera.position.fromArray(v.eye);
    yaw = v.yaw;
    pitch = v.pitch;
    camera.fov = v.fov;
    canvas.dataset.mode = "flight";
    canvas.dataset.view = k;
    resize();
    render();
  }
  el("reset").onclick = reset;
  el("mapNote").textContent = "圆点为观察机位，箭头为当前朝向";
  el("bridgeDiagnostic").hidden = true;
  toggle.onclick = () => {
    plan.hidden = !plan.hidden;
    toggle.setAttribute("aria-expanded", String(!plan.hidden));
    map();
  };
  addEventListener("resize", () => {
    resize();
    request();
  });
  addEventListener("keydown", (e) => {
    if (
      e.altKey ||
      e.metaKey ||
      e.ctrlKey ||
      e.target.closest("select,input,dialog") ||
      !/^(Key[WEASDQC]|Arrow(Up|Down|Left|Right)|Shift(Left|Right))$/.test(
        e.code,
      )
    )
      return;
    e.preventDefault();
    if (!keys.size) prev = performance.now() - 8;
    keys.add(e.code);
    request();
  });
  addEventListener("keyup", (e) => keys.delete(e.code));
  addEventListener("blur", () => {
    keys.clear();
    drag = null;
  });
  look.onclick = async () => {
    try {
      if (document.pointerLockElement) document.exitPointerLock();
      else await canvas.requestPointerLock();
    } catch {
      look.textContent = "请拖动环顾";
    }
  };
  document.addEventListener("pointerlockchange", () => {
    drag = null;
    look.textContent = document.pointerLockElement
      ? "Esc 释放鼠标"
      : "鼠标自由环顾";
  });
  canvas.addEventListener("pointerdown", (e) => {
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    drag = [e.clientX, e.clientY];
  });
  canvas.addEventListener("lostpointercapture", () => (drag = null));
  document.addEventListener("pointermove", (e) => {
    const locked = document.pointerLockElement === canvas;
    if (!locked && (!drag || e.target !== canvas)) return;
    yaw -= (locked ? e.movementX : e.clientX - drag[0]) * 0.0025;
    pitch = Math.max(
      -1.56,
      Math.min(
        1.56,
        pitch - (locked ? e.movementY : e.clientY - drag[1]) * 0.0025,
      ),
    );
    if (!locked) drag = [e.clientX, e.clientY];
    request();
  });
  for (const button of document.querySelectorAll("[data-key]")) {
    const k = button.dataset.key;
    button.onpointerdown = (e) => {
      button.setPointerCapture(e.pointerId);
      keys.add(k);
      if (req) cancelAnimationFrame(req);
      prev = performance.now() - 73;
      move(performance.now());
    };
    button.onlostpointercapture = () => keys.delete(k);
  }
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const v =
        Math.sign(e.deltaY) *
        -Math.min(7, Math.max(0.6, (camera.position.z - 9) * 0.09));
      camera.position.addScaledVector(
        camera.getWorldDirection(new T.Vector3()),
        v,
      );
      request();
    },
    { passive: false },
  );
  document
    .querySelector("dialog")
    .addEventListener("close", () => keys.clear());
  return { place };
}
