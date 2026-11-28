import { useEffect, useRef } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { KEYS } from "./Keyboard";

// Same props as the 2D Keyboard, so pages can swap freely.
export interface KeyboardProps {
  selected?: Set<number>;
  onSelect?: (next: Set<number>) => void;
  single?: boolean;
  label?: (i: number) => string;
  fill?: (i: number) => number | undefined;     // 0..1 travel -> key sinks
  color?: (i: number) => string | undefined;    // LED colour (css), undefined = off
  active?: (i: number) => boolean;
  muted?: (i: number) => boolean;
  sub?: (i: number) => string | undefined;
  onKey?: (i: number) => void;
  onUnavailable?: () => void;
  aspect?: number;   // canvas height / width
  /** Camera offset from the default angle (radians), eased toward on change. */
  pose?: { yaw: number; pitch: number };
  /** Read the props fresh every frame instead of from the last render. */
  source?: () => KeyboardProps;
  showcase?: {
    progress: () => number;
    onReady: () => void;
    onUnavailable: () => void;
  };
}

/* ---------------------------------------------------------------------------
 * AULA WIN68 HE, modelled in millimetres from the product references:
 * 321 x 109 mm, thin-bezel plastic tray with a wedge profile, sculpted OEM/Cherry-style
 * PBT caps, south-facing per-key RGB, strap loop on the left side, AULA mark front-right.
 * ------------------------------------------------------------------------- */
const PITCH = 19.05;
const CASE_W = 321, CASE_D = 109;
const H_FRONT = 17, H_BACK = 22;
const TILT = Math.atan((H_BACK - H_FRONT) / CASE_D);
const BEZEL_X = (CASE_W - 16 * PITCH) / 2, BEZEL_Z = (CASE_D - 5 * PITCH) / 2;
const RIM = 3.5;                // rim stands above the plate
const CAP_BASE = 6.2;           // cap bottom above the plate (switch housing)
const TRAVEL_MM = 3.4, LIFT_MM = 0.9;
const ROW_H = [9.6, 8.1, 7.5, 8.0, 8.4];      // row sculpt: height (mm)
const ROW_TILT = [8, 3, -1, -5, -8];          // and top tilt (deg, + faces the user)

const BG = new THREE.Color("#0e0e12");        // lands on the stage colour (#060608) after tone mapping
const CAP = new THREE.Color("#141416");
const CAP_SEL = new THREE.Color("#2e2415");
const ACCENT = "#e8a33d";
const PX_PER_MM = 26;

function roundedRect(w: number, d: number, r: number, seg: number): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  const cs: [number, number, number][] = [
    [w / 2 - r, d / 2 - r, 0], [-w / 2 + r, d / 2 - r, Math.PI / 2],
    [-w / 2 + r, -d / 2 + r, Math.PI], [w / 2 - r, -d / 2 + r, 1.5 * Math.PI],
  ];
  for (const [cx, cz, a0] of cs)
    for (let s = 0; s <= seg; s++) {
      const a = a0 + (s / seg) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cz + Math.sin(a) * r));
    }
  return pts;
}

interface CapGeo { side: THREE.BufferGeometry; top: THREE.BufferGeometry; skirt: THREE.BufferGeometry; topW: number; topD: number }

/** Sculpted keycap: lofted rounded-rect frustum with a tilted, dished top (UV-mapped for the legend). */
function makeCap(wU: number, row: number): CapGeo {
  const bw = wU * PITCH - 1.1, bd = PITCH - 1.1;
  const tw = bw - 6.0, td = bd - 4.6;
  const h = ROW_H[row], tilt = THREE.MathUtils.degToRad(ROW_TILT[row]);
  const topZ = -0.5;
  const SEG = 5, K = 10, RINGS = 7, DISH = 0.75;
  const bottom = roundedRect(bw, bd, 1.6, SEG);
  const top = roundedRect(tw, td, 2.6, SEG);
  const n = bottom.length;
  const dish = (x: number) => DISH * (1 - Math.min(1, (x / (tw / 2)) ** 2));
  const rimY = (x: number, z: number) => h - Math.tan(tilt) * (z - topZ) - dish(x) * 0;   // edge of the top
  const surfY = (x: number, z: number) => h - Math.tan(tilt) * (z - topZ) - dish(x);

  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let k = 0; k <= K; k++) {
    const t = k / K;
    const e = 1 - (1 - t) ** 1.15;
    for (let j = 0; j < n; j++) {
      const x = bottom[j].x + (top[j].x - bottom[j].x) * e;
      const z = bottom[j].y + (top[j].y + topZ - bottom[j].y) * e;
      pos.push(x, t * rimY(top[j].x, top[j].y + topZ), z);
      const front = THREE.MathUtils.clamp(0.45 + 0.55 * (z / (bd / 2)), 0, 1);   // south-facing LED
      const v = Math.max(0, 1 - t / 0.6) ** 1.6 * front;
      col.push(v, v, v);
    }
  }
  for (let k = 0; k < K; k++)
    for (let j = 0; j < n; j++) {
      const a = k * n + j, b = k * n + ((j + 1) % n), c = (k + 1) * n + j, d = (k + 1) * n + ((j + 1) % n);
      idx.push(a, c, b, b, c, d);
    }
  const side = new THREE.BufferGeometry();
  side.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  side.setIndex(idx);
  side.computeVertexNormals();
  const skirt = side.clone();
  skirt.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  skirt.scale(1.004, 1, 1.004);

  const tp: number[] = [0, surfY(0, topZ), topZ], tu: number[] = [0.5, 0.5], ti: number[] = [];
  for (let r = 1; r <= RINGS; r++) {
    const s = r / RINGS;
    for (let j = 0; j < n; j++) {
      const x = top[j].x * s, z = top[j].y * s + topZ;
      tp.push(x, r === RINGS ? rimY(x, z) : surfY(x, z), z);
      tu.push(x / tw + 0.5, 1 - ((z - topZ) / td + 0.5));
    }
  }
  for (let j = 0; j < n; j++) ti.push(0, 1 + ((j + 1) % n), 1 + j);
  for (let r = 1; r < RINGS; r++)
    for (let j = 0; j < n; j++) {
      const a = 1 + (r - 1) * n + j, b = 1 + (r - 1) * n + ((j + 1) % n), c = 1 + r * n + j, d = 1 + r * n + ((j + 1) % n);
      ti.push(a, d, c, a, b, d);
    }
  const topG = new THREE.BufferGeometry();
  topG.setAttribute("position", new THREE.Float32BufferAttribute(tp, 3));
  topG.setAttribute("uv", new THREE.Float32BufferAttribute(tu, 2));
  topG.setIndex(ti);
  topG.computeVertexNormals();
  return { side, top: topG, skirt, topW: tw, topD: td };
}

/** Thin-bezel tray, wedge profile (17 mm front, 22 mm back), opening for the deck. */
function makeCase(): THREE.BufferGeometry {
  const outer = new THREE.Shape(roundedRect(CASE_W, CASE_D, 4, 6));
  outer.holes.push(new THREE.Path(roundedRect(CASE_W - 2 * BEZEL_X + 1.2, CASE_D - 2 * BEZEL_Z + 1.2, 1.2, 4).reverse()));
  const g = new THREE.ExtrudeGeometry(outer, { depth: H_BACK, bevelEnabled: true, bevelThickness: 0.9, bevelSize: 0.9, bevelSegments: 3, curveSegments: 6 });
  g.rotateX(-Math.PI / 2);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let v = 0; v < p.count; v++) {
    const t = THREE.MathUtils.clamp((p.getZ(v) + CASE_D / 2) / CASE_D, 0, 1);
    p.setY(v, p.getY(v) * (H_BACK + (H_FRONT - H_BACK) * t) / H_BACK);
  }
  g.computeVertexNormals();
  return g;
}

function canvasTex(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const radial = (inner: number) => canvasTex((g, w, h) => {
  const grd = g.createRadialGradient(w / 2, h / 2, inner, w / 2, h / 2, w / 2);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.4, "rgba(255,255,255,.35)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
}, 128, 128);

const uiFont = () => getComputedStyle(document.documentElement).getPropertyValue("--font").trim() || "sans-serif";

interface KeyObj {
  i: number;
  group: THREE.Group;
  side: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  top: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  skirt: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  glow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  core: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  legendKey: string;
  depth: number;
  lift: number;
  sel: number;
  led: THREE.Color;
}

function drawLegend(k: KeyObj, text: string, sub: string | undefined, ink: string, bg: THREE.Color) {
  const id = `${text}|${sub}|${ink}|${bg.getHexString()}`;
  if (k.legendKey === id) return;
  k.legendKey = id;
  const c = k.canvas, g = c.getContext("2d")!;
  g.fillStyle = `#${bg.getHexString(THREE.SRGBColorSpace)}`;
  g.fillRect(0, 0, c.width, c.height);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = ink;
  const size = (text.length > 5 ? 2.5 : text.length > 2 ? 2.9 : 3.5) * PX_PER_MM;
  g.font = `600 ${size}px ${uiFont()}`;
  g.fillText(text, c.width / 2, sub ? c.height * 0.42 : c.height / 2);
  if (sub) {
    g.fillStyle = "#77777f";
    g.font = `500 ${2.0 * PX_PER_MM}px ${uiFont()}`;
    g.fillText(sub, c.width / 2, c.height * 0.76);
  }
  k.tex.needsUpdate = true;
}

export default function Keyboard3D(props: KeyboardProps) {
  const host = useRef<HTMLDivElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const drag = useRef<{ adding: boolean; base: Set<number> } | null>(null);

  useEffect(() => {
    const el = host.current!;
    const showcase = propsRef.current.showcase;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); }
    catch (error) {
      const fallback = showcase?.onUnavailable ?? propsRef.current.onUnavailable;
      if (!fallback) throw error;
      fallback();
      return;
    }
    const pixelRatio = Math.min(devicePixelRatio, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = BG;
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.35;

    const camera = new THREE.PerspectiveCamera(18, 2, 10, 5000);
    const target = new THREE.Vector3(0, 12, 4);
    scene.add(new THREE.HemisphereLight("#ffffff", "#202024", 0.55));
    const keyLight = new THREE.DirectionalLight("#ffffff", 1.9);
    keyLight.position.set(-160, 320, 220);
    const rimLight = new THREE.DirectionalLight("#cfd6ff", 0.6);
    rimLight.position.set(120, 140, -300);
    scene.add(keyLight, rimLight);

    const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType }));
    composer.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.55, 0.45, 0.86);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());

    const board = new THREE.Group();
    scene.add(board);

    const shadowTex = canvasTex((g, w, h) => {
      g.filter = "blur(18px)";
      g.fillStyle = "rgba(0,0,0,.85)";
      g.fillRect(40, 40, w - 80, h - 80);
    }, 512, 200);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(CASE_W + 46, CASE_D + 40), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -1.2;
    board.add(shadow);

    const plastic = new THREE.MeshStandardMaterial({ color: "#1c1c1f", roughness: 0.72, metalness: 0 });
    board.add(new THREE.Mesh(makeCase(), plastic));

    const loopShape = new THREE.Shape(roundedRect(7, 17, 2.2, 4));
    loopShape.holes.push(new THREE.Path(roundedRect(3, 12, 1.2, 3).reverse()));
    const strapLoop = new THREE.Mesh(new THREE.ExtrudeGeometry(loopShape, { depth: 5, bevelEnabled: true, bevelSize: 0.5, bevelThickness: 0.5, bevelSegments: 2 }), plastic);
    strapLoop.rotation.x = -Math.PI / 2;
    strapLoop.position.set(-CASE_W / 2 - 2.6, H_BACK - 9, -CASE_D / 2 + 22);
    board.add(strapLoop);

    const markTex = canvasTex((g, w, h) => {
      g.fillStyle = "rgba(255,255,255,.22)";
      g.font = `600 ${h * 0.62}px ${uiFont()}`;
      g.textBaseline = "middle";
      (g as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${h * 0.18}px`;
      g.fillText("AULA", 0, h / 2);
    }, 256, 64);
    const mark = new THREE.Mesh(new THREE.PlaneGeometry(24, 6), new THREE.MeshBasicMaterial({ map: markTex, transparent: true, depthWrite: false }));
    mark.position.set(CASE_W / 2 - 30, H_FRONT * 0.5, CASE_D / 2 + 0.95);
    board.add(mark);

    const deck = new THREE.Group();
    deck.position.set(0, (H_FRONT + H_BACK) / 2 - RIM, 0);
    deck.rotation.x = TILT;
    board.add(deck);

    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(CASE_W - 2 * BEZEL_X + 1, CASE_D - 2 * BEZEL_Z + 1),
      new THREE.MeshStandardMaterial({ color: "#0b0b0c", roughness: 0.45, metalness: 0.6 }),
    );
    plate.rotation.x = -Math.PI / 2;
    deck.add(plate);

    const softTex = radial(6), coreTex = radial(1);
    const capCache = new Map<string, CapGeo>();
    const capGeo = (w: number, row: number) => {
      const id = `${w}|${row}`;
      if (!capCache.has(id)) capCache.set(id, makeCap(w, row));
      return capCache.get(id)!;
    };

    const keys: KeyObj[] = KEYS.map((k) => {
      const geo = capGeo(k.w, Math.round(k.y));
      const x = (k.x + k.w / 2) * PITCH - 8 * PITCH;
      const z = (k.y + 0.5) * PITCH - 2.5 * PITCH;
      const group = new THREE.Group();
      group.position.set(x, CAP_BASE, z);
      deck.add(group);

      const side = new THREE.Mesh(geo.side, new THREE.MeshStandardMaterial({ color: CAP.clone(), roughness: 0.82, metalness: 0 }));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(geo.topW * PX_PER_MM);
      canvas.height = Math.round(geo.topD * PX_PER_MM);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const top = new THREE.Mesh(geo.top, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8, metalness: 0 }));
      const skirt = new THREE.Mesh(geo.skirt, new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }));
      side.userData.i = top.userData.i = k.i;
      group.add(side, top, skirt);

      const light = (map: THREE.Texture, w: number, d: number, dz: number, y: number) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({
          map, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
        }));
        m.rotation.x = -Math.PI / 2;
        m.position.set(x, y, z + dz);
        deck.add(m);
        return m;
      };
      const glow = light(softTex, k.w * PITCH + 10, 30, 4, 0.2);
      const core = light(coreTex, Math.min(k.w * PITCH, 26) * 0.55, 9, 6, 0.3);   // south-facing LED

      return { i: k.i, group, side, top, skirt, glow, core, canvas, tex, legendKey: "", depth: 0, lift: 0, sel: 0, led: new THREE.Color(0, 0, 0) };
    });

    const view = { yaw: 0, pitch: 0, tYaw: 0, tPitch: 0 };
    const P = (): KeyboardProps => { const r = propsRef.current; return r.source ? r.source() : r; };
    const pose = { ...(P().pose ?? { yaw: 0, pitch: 0 }) };
    let storyProgress = showcase?.progress() ?? 0;
    const par = { x: 0, y: 0 }, parT = { x: 0, y: 0 };
    let dist = 1000;
    const fit = () => {
      const half = THREE.MathUtils.degToRad(camera.fov / 2);
      dist = Math.max((CASE_W + 60) / (2 * Math.tan(half) * camera.aspect), (CASE_D * 0.9 + 60) / (2 * Math.tan(half)));
    };
    const place = () => {
      if (showcase) storyProgress += (showcase.progress() - storyProgress) * 0.13;
      const yaw = (showcase ? 0.21 - 0.14 * storyProgress : 0) + pose.yaw + view.yaw + par.x * 0.04;
      const elevation = showcase ? 20 + 24 * storyProgress : 50;
      const pitch = THREE.MathUtils.degToRad(elevation) + pose.pitch + view.pitch + (showcase ? 0 : par.y * 0.04);
      camera.position.set(
        target.x + Math.sin(yaw) * dist * Math.cos(pitch),
        target.y + Math.sin(pitch) * dist,
        target.z + Math.cos(yaw) * dist * Math.cos(pitch),
      );
      camera.lookAt(target);
    };
    const resize = () => {
      const w = el.clientWidth, h = Math.round(w * (propsRef.current.aspect ?? 0.42));
      renderer.setSize(w, h, false);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);
      bloom.resolution.set(w, h);
      renderer.domElement.style.width = `${w}px`;
      renderer.domElement.style.height = `${h}px`;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      fit();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const pickables = keys.flatMap((k) => [k.side, k.top]);
    const pick = (e: PointerEvent): number | null => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hit = ray.intersectObjects(pickables, false)[0];
      return hit ? (hit.object.userData.i as number) : null;
    };

    let rotating: { x: number; y: number; yaw: number; pitch: number } | null = null;
    let hover: number | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.button === 2 && !showcase) { rotating = { x: e.clientX, y: e.clientY, yaw: view.tYaw, pitch: view.tPitch }; return; }
      if (e.button !== 0) return;
      const i = pick(e);
      if (i === null) return;
      const p = P();
      if (p.onKey) { p.onKey(i); return; }
      if (!p.onSelect || !p.selected) return;
      if (p.single) { p.onSelect(new Set([i])); return; }
      const multi = e.shiftKey || e.ctrlKey || e.metaKey;
      const base = multi ? new Set(p.selected) : new Set<number>();
      const adding = multi ? !p.selected.has(i) : true;
      adding ? base.add(i) : base.delete(i);
      drag.current = { adding, base };
      p.onSelect(new Set(base));
    };
    const onMove = (e: PointerEvent) => {
      if (rotating) {
        view.tYaw = THREE.MathUtils.clamp(rotating.yaw - (e.clientX - rotating.x) * 0.004, -0.7, 0.7);
        view.tPitch = THREE.MathUtils.clamp(rotating.pitch + (e.clientY - rotating.y) * 0.003, -0.5, 0.45);
        return;
      }
      const i = pick(e);
      hover = i;
      renderer.domElement.style.cursor = i !== null ? "pointer" : "default";
      const d = drag.current;
      const sel = P().onSelect;
      if (d && i !== null && sel && d.base.has(i) !== d.adding) {
        d.adding ? d.base.add(i) : d.base.delete(i);
        sel(new Set(d.base));
      }
    };
    const onWinMove = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      parT.x = THREE.MathUtils.clamp((e.clientX - (r.left + r.width / 2)) / (r.width / 2), -1.3, 1.3);
      parT.y = THREE.MathUtils.clamp((e.clientY - (r.top + r.height / 2)) / (r.height / 2), -1.3, 1.3);
    };
    const onLeave = () => { hover = null; };
    const onUp = () => {
      drag.current = null;
      if (rotating) { rotating = null; view.tYaw = 0; view.tPitch = 0; }
    };
    const noMenu = (e: Event) => e.preventDefault();
    const cv = renderer.domElement;
    cv.addEventListener("pointerdown", onDown);
    cv.addEventListener("pointermove", onMove);
    cv.addEventListener("pointerleave", onLeave);
    cv.addEventListener("contextmenu", noMenu);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointermove", onWinMove);

    let raf = 0;
    let firstFrame = true;
    const led = new THREE.Color(), capCol = new THREE.Color();
    const loop = () => {
      view.yaw += (view.tYaw - view.yaw) * 0.12;
      view.pitch += (view.tPitch - view.pitch) * 0.12;
      par.x += (parT.x - par.x) * 0.06;
      par.y += (parT.y - par.y) * 0.06;
      const p = P();
      const tp = p.pose ?? { yaw: 0, pitch: 0 };
      // ease-out toward the tab's angle
      pose.yaw += (tp.yaw - pose.yaw) * 0.075;
      pose.pitch += (tp.pitch - pose.pitch) * 0.075;
      place();

      for (const k of keys) {
        const i = k.i;
        const t = THREE.MathUtils.clamp(p.fill?.(i) ?? 0, 0, 1);
        k.depth += (t - k.depth) * 0.5;
        k.lift += ((hover === i ? 1 : 0) - k.lift) * 0.2;
        k.group.position.y = CAP_BASE - k.depth * TRAVEL_MM + k.lift * LIFT_MM * (1 - k.depth);

        const css = p.color?.(i);
        if (css) led.setStyle(css); else led.setRGB(0, 0, 0);
        k.led.lerp(led, 0.3);
        // Always visible: the glow fades to black with its colour instead of popping on and off.
        k.glow.visible = k.core.visible = k.skirt.visible = true;
        k.glow.material.color.copy(k.led).multiplyScalar(0.55);
        k.core.material.color.copy(k.led).multiplyScalar(2.2);
        k.skirt.material.color.copy(k.led).multiplyScalar(0.55);

        const sel = !!p.selected?.has(i);
        k.sel += ((sel ? 1 : 0) - k.sel) * 0.25;
        capCol.copy(CAP).lerp(CAP_SEL, k.sel);
        if (hover === i) capCol.offsetHSL(0, 0, 0.02 * k.lift);
        k.side.material.color.copy(capCol);
        k.top.material.color.setScalar(hover === i ? 1.08 : 1);

        const down = !!p.active?.(i);
        const txt = p.label ? p.label(i) : KEYS[i].label;
        const ink = sel ? ACCENT : down ? "#ffffff" : p.muted?.(i) ? "#4a4a50" : "#e6e6e8";
        drawLegend(k, txt, p.sub?.(i), ink, sel ? CAP_SEL : CAP);
      }
      composer.render();
      if (firstFrame) { firstFrame = false; showcase?.onReady(); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointermove", onWinMove);
      composer.dispose();
      renderer.dispose();
      pmrem.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose();
      });
      keys.forEach((k) => k.tex.dispose());
      [softTex, coreTex, shadowTex, markTex].forEach((t) => t.dispose());
      el.removeChild(renderer.domElement);
    };
  }, []);

  return <div className={props.showcase ? "kb3d kb3d-showcase" : "kb3d"} ref={host} />;
}
