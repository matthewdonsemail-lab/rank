import { Suspense, useEffect, useMemo, useRef, type MutableRefObject, type ReactNode, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { applyClayDither } from "./ClayDither";
import { useSceneDrag, type DragRecord } from "./useSceneDrag";
import { Chain, MAX_STRETCH, StudioEnvironment, createPointerState, type PointerState, type TetherMetrics } from "./ChainlinkBackground";
import { ScreenOutline } from "./ScreenOutline";
import { PAGE_COLOR } from "./SceneCanvas";

const NOKIA_URL = "/3D/nokia.glb";

const ROOM_EDGE = 4;
const ROOM_HALF = ROOM_EDGE / 2;
const FILLET_RADIUS = 0.22;
const ROLL_RADIUS = 2.4;
const ROLL_ARC = (100 * Math.PI) / 180;
const ROLL_STEPS = 22;
const EDGE_SEGMENTS = 18;
const CORNER_SEGMENTS = 10;

const NOKIA_SIZE = 1.15;
const HERO_SCALE = 3;
const YAW_RADIUS = 0.25;
const RED_RADIUS = 0.25;
const PHONE_FROM_RED = 0.45;
/** Fixed turntable spin on the phone itself, so it hangs at a slight angle instead of face-on. Degrees. */
const PHONE_SPIN_DEG = 14;
const phoneSpin = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, THREE.MathUtils.degToRad(PHONE_SPIN_DEG), 0));
/**
 * Draw the red clasp ball and the yellow tail knob.
 *
 * Off for now: together they eat a lot of space, and with them hidden the
 * phone sits right beside the tail ring. Flip back on to restore the clasp.
 */
const SHOW_CLASP_BALLS = false;
/** Shared +Z: the axis the yaw frame is aimed along. Hoisted — never allocate per frame. */
const Z_AXIS = new THREE.Vector3(0, 0, 1);
/** Shared +Y: used as the phone's oriented vertical drag axis. */
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const scratchScreenRight = new THREE.Vector3();
const scratchScreenUp = new THREE.Vector3();
const scratchFacing = new THREE.Vector3();
const scratchPhoneUp = new THREE.Vector3();
const scratchDragDelta = new THREE.Vector3();
const scratchTetherDelta = new THREE.Vector3();
const scratchRawDragPoint = new THREE.Vector3();

export const CLAY_ROOM_CAMERA: [number, number, number] = [9, 3.2, 16];
export const CLAY_ROOM_HORIZONTAL_FOV = 51;

const CLAY_DITHER = {
  solidColor: "#2A8CFF",
  shadeColor: "#154680",
  cellSize: 3,
  blackPoint: 0.12,
  whitePoint: 0.95,
} as const;

function clamp01(v: number) { return Math.min(Math.max(v, 0), 1); }
function lerp(a: number, b: number, t: number) { return a + (b - a) * t; }
function smoothstep(t: number) { const x = clamp01(t); return x * x * (3 - 2 * x); }

function roundedLoop(half: number, bottom: number, top: number, radius: number): [number, number][] {
  const points: [number, number][] = [];
  const s = Math.max(half - radius, 0.001);
  const add = (x: number, y: number) => points.push([x, y]);
  for (let i = 0; i < EDGE_SEGMENTS; i++) add(lerp(-s, s, i / EDGE_SEGMENTS), top);
  for (let i = 0; i < CORNER_SEGMENTS; i++) { const a = Math.PI / 2 - i / CORNER_SEGMENTS * Math.PI / 2; add(s + Math.cos(a) * radius, top - radius + Math.sin(a) * radius); }
  for (let i = 0; i < EDGE_SEGMENTS; i++) add(half, lerp(top - radius, bottom + radius, i / EDGE_SEGMENTS));
  for (let i = 0; i < CORNER_SEGMENTS; i++) { const a = -i / CORNER_SEGMENTS * Math.PI / 2; add(s + Math.cos(a) * radius, bottom + radius + Math.sin(a) * radius); }
  for (let i = 0; i < EDGE_SEGMENTS; i++) add(lerp(s, -s, i / EDGE_SEGMENTS), bottom);
  for (let i = 0; i < CORNER_SEGMENTS; i++) { const a = -Math.PI / 2 - i / CORNER_SEGMENTS * Math.PI / 2; add(-s + Math.cos(a) * radius, bottom + radius + Math.sin(a) * radius); }
  for (let i = 0; i < EDGE_SEGMENTS; i++) add(-half, lerp(bottom + radius, top - radius, i / EDGE_SEGMENTS));
  for (let i = 0; i < CORNER_SEGMENTS; i++) { const a = Math.PI - i / CORNER_SEGMENTS * Math.PI / 2; add(-s + Math.cos(a) * radius, top - radius + Math.sin(a) * radius); }
  return points;
}

function makeRoomGeometry() {
  const rings: { z: number; half: number; bottom: number; top: number; radius: number; fade: number }[] = [];
  for (let k = 0; k <= 6; k++) {
    const t = k / 6;
    const a = t * Math.PI / 2;
    const inset = FILLET_RADIUS * (1 - Math.sin(a));
    rings.push({ z: -ROOM_HALF + FILLET_RADIUS * (1 - Math.cos(a)), half: ROOM_HALF - inset, bottom: inset, top: ROOM_EDGE - inset, radius: lerp(0.08, FILLET_RADIUS, Math.sin(a)), fade: 0 });
  }
  for (let k = 1; k <= 6; k++) rings.push({ z: lerp(-ROOM_HALF + FILLET_RADIUS, ROOM_HALF, k / 6), half: ROOM_HALF, bottom: 0, top: ROOM_EDGE, radius: FILLET_RADIUS, fade: 0 });
  for (let k = 1; k <= ROLL_STEPS; k++) {
    const u = k / ROLL_STEPS;
    const a = u * ROLL_ARC;
    const reach = ROLL_RADIUS * (1 - Math.cos(a));
    rings.push({ z: ROOM_HALF + ROLL_RADIUS * Math.sin(a), half: ROOM_HALF + reach, bottom: -reach, top: ROOM_EDGE + reach, radius: FILLET_RADIUS + reach * 0.35, fade: smoothstep((u - 0.08) / 0.67) });
  }
  const loop = roundedLoop(1, 0, 1, 0.1);
  const n = loop.length;
  const p: number[] = [], c: number[] = [], f: number[] = [], idx: number[] = [];
  const cool = new THREE.Color("#E4E8EE"), lit = new THREE.Color("#FFFDF8"), page = new THREE.Color(PAGE_COLOR), color = new THREE.Color();
  const shade = (x: number, y: number, z: number) => {
    const back = clamp01((ROOM_HALF - z) / ROOM_EDGE);
    const t = y < ROOM_EDGE / 2 ? lerp(0.88, 0.98, 1 - Math.min(1, Math.hypot(x / 1.2, z / 1.2))) : lerp(0.98, 0.92, back);
    color.copy(cool).lerp(lit, clamp01(t));
  };
  const starts: number[] = [];
  const push = (x: number, y: number, z: number, fade: number) => { p.push(x, y, z); shade(x, y, z); color.lerp(page, fade); c.push(color.r, color.g, color.b); f.push(fade); };
  push(0, ROOM_EDGE / 2, -ROOM_HALF, 0);
  for (const r of rings) { starts.push(p.length / 3); for (const [x, y] of roundedLoop(r.half, r.bottom, r.top, r.radius)) push(x, y, r.z, r.fade); }
  for (let i = 0; i < n; i++) idx.push(0, starts[0] + (i + 1) % n, starts[0] + i);
  for (let r = 0; r < starts.length - 1; r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(starts[r] + i, starts[r + 1] + i, starts[r] + j, starts[r] + j, starts[r + 1] + i, starts[r + 1] + j); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  g.setAttribute("aFade", new THREE.Float32BufferAttribute(f, 1));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function useRoomMaterial() {
  return useMemo(() => {
    const m = new THREE.MeshStandardMaterial({ color: "#FFFFFF", metalness: 0, roughness: 0.95, vertexColors: true, side: THREE.DoubleSide });
    m.onBeforeCompile = shader => {
      shader.uniforms.roomPage = { value: new THREE.Color(PAGE_COLOR).convertLinearToSRGB() };
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float aFade;\nvarying float vRoomFade;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvRoomFade = aFade;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vRoomFade;\nuniform vec3 roomPage;").replace("#include <colorspace_fragment>", "#include <colorspace_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, roomPage, clamp(vRoomFade, 0.0, 1.0));");
    };
    m.customProgramCacheKey = () => "clay-room-yaw-v2";
    return m;
  }, []);
}

function ClayRoomShell({ meshRef }: { meshRef: RefObject<THREE.Mesh> }) {
  const geometry = useMemo(makeRoomGeometry, []);
  const material = useRoomMaterial();
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  return <mesh ref={meshRef} geometry={geometry} material={material} receiveShadow />;
}

function placed(scene: THREE.Object3D, size: number) {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const bounds = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = size / Math.max(bounds.x, bounds.y, bounds.z, 1e-6);
  return { scale, center, offset: new THREE.Vector3(-center.x * scale, -box.min.y * scale, -center.z * scale) };
}

function PhoneModel({ scene, scale, yawGroup }: { scene: THREE.Object3D; scale: number; yawGroup: THREE.Group }) {
  const p = useMemo(() => placed(scene, NOKIA_SIZE), [scene]);
  useEffect(() => { scene.traverse(o => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.receiveShadow = true; const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => applyClayDither(m, CLAY_DITHER)); } }); }, [scene]);
  // No outline geometry here any more. The border around the phone comes from
  // <ScreenOutline />, the same silhouette dilation the Hero uses, so it is
  // derived from what is actually drawn rather than from extra meshes.
  const root = useMemo(() => {
    const group = new THREE.Group();
    const model = new THREE.Group(); model.position.copy(p.offset); model.scale.setScalar(p.scale * scale);
    model.add(scene.clone(true)); group.add(model);
    return group;
  }, [scene, p, scale]);
  useEffect(() => { yawGroup.add(root); return () => { yawGroup.remove(root); }; }, [yawGroup, root]);
  return null;
}

const tetherMetrics: { current: TetherMetrics | null } = { current: null };
// While the assembly is held, the tail hangs off the grip so the drag pulls
// the chain along. Null the rest of the time: the tail swings free and the
// assembly follows the knob instead.
const dragPin: { current: THREE.Vector3 | null } = { current: null };
const dragPinVec = new THREE.Vector3();

/**
 * Stretch progress for the headline, hero logic: 0 at rest length, 1 at the
 * backstop. Throttled to movement so the consumer is not re-rendered every
 * frame; settling back to 0 clears it.
 *
 * Called from both sides of the held/free split. It used to run only when
 * free, so the first report came on release — the scramble fired when letting
 * go, exactly backwards. Reporting while held makes the pull itself drive it.
 */
function reportPull(
  position: THREE.Vector3,
  m: TetherMetrics,
  lastPullRef: MutableRefObject<number>,
  onPullRef: MutableRefObject<((progress: number) => void) | undefined>,
) {
  scratchTetherDelta.copy(position).sub(m.anchorWorld);
  const ratio = scratchTetherDelta.length() / Math.max(m.reachWorld, 1e-6);
  const progress = Math.min(1, Math.max(0, (ratio - 1) / (MAX_STRETCH - 1)));
  if (Math.abs(progress - lastPullRef.current) > 0.005) {
    lastPullRef.current = progress;
    onPullRef.current?.(progress);
  }
}

function HeroAssembly({
  onPullRef,
  lastPullRef,
}: {
  /** Latest pull callback, via ref so the frame loop never re-subscribes. */
  onPullRef: MutableRefObject<((progress: number) => void) | undefined>;
  /** Last reported progress, so the callback only fires when it moves. */
  lastPullRef: MutableRefObject<number>;
}) {
  const { scene } = useGLTF(NOKIA_URL);
  const yaw = useMemo(() => new THREE.Group(), []);
  const red = useMemo(() => {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(RED_RADIUS, 24, 18), new THREE.MeshStandardMaterial({ color: "#E0261B", roughness: 0.55 }));
    ball.visible = SHOW_CLASP_BALLS;
    return ball;
  }, []);
  const attachment = useMemo(() => new THREE.Group(), []);
  const redGroup = useMemo(() => new THREE.Group(), []);
  const phoneRoot = useMemo(() => new THREE.Group(), []);
  const outward = useMemo(() => new THREE.Vector3(), []);
  const yellow = useMemo(() => new THREE.Vector3(), []);
  const anchor = useMemo(() => new THREE.Vector3(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const modelScale = HERO_SCALE;
  // The hook owns a separate raw pointer target. The actual assembly position is
  // driven from its frame-local drag axes below, so the pointer's X/Y/Z hit point
  // can never directly override the phone's intended movement direction.
  const dragPos = useMemo(() => new THREE.Vector3(), []);
  const dragPoint = useMemo(() => new THREE.Vector3(), []);
  const held = useRef(false);
  const returning = useRef(false);
  const camera = useThree((state) => state.camera);
  const record = useMemo<DragRecord>(() => ({ group: yaw, position: dragPoint }), [yaw, dragPoint]);
  useSceneDrag([record], ({ record: moved, released, point }) => {
    held.current = !released;
    if (!released) {
      returning.current = false;
      if (point) {
        // Start from the phone's current position. The first pointer hit only
        // establishes the raw reference point; it does not teleport the assembly.
        dragPos.copy(yaw.position);
        dragPoint.copy(point);
        scratchRawDragPoint.copy(point);
      } else {
        // `moved.position` is the pointer's raw world-space hit supplied by the
        // drag hook. Convert its delta into the phone's own oriented X/Y drag frame:
        // horizontal drag follows the phone's facing direction, while vertical drag
        // follows the phone's local +Y/-Y. This gives left, up-left and down-left
        // movement without changing the phone's existing angle.
        scratchDragDelta.copy(moved.position).sub(scratchRawDragPoint);
        scratchRawDragPoint.copy(moved.position);

        const cameraForward = camera.getWorldDirection(scratchFacing).normalize();
        scratchScreenRight.copy(cameraForward).cross(camera.up).normalize();
        scratchScreenUp.copy(camera.up).normalize();

        const screenX = scratchDragDelta.dot(scratchScreenRight);
        const screenY = scratchDragDelta.dot(scratchScreenUp);

        scratchFacing.set(0, 0, 1).applyQuaternion(yaw.quaternion).normalize();
        scratchPhoneUp.copy(Y_AXIS).applyQuaternion(yaw.quaternion).normalize();

        // Screen-left maps to the phone's facing (+Z) direction.
        dragPos.addScaledVector(scratchFacing, -screenX);
        // Screen-up/down maps to the phone's oriented Y axis, so a tilted phone
        // naturally produces up-left/down-left motion while its angle stays fixed.
        dragPos.addScaledVector(scratchPhoneUp, screenY);
      }
    } else {
      returning.current = true;
    }
  });

  useEffect(() => {
    yaw.add(attachment);
    attachment.add(redGroup);
    attachment.add(phoneRoot);
    redGroup.add(red);
    red.castShadow = true;
    return () => { yaw.remove(attachment); red.geometry.dispose(); (red.material as THREE.Material).dispose(); };
  }, [yaw, attachment, redGroup, phoneRoot, red]);


  useFrame((_, delta) => {
    const dt = Math.min(delta, 1 / 30);
    const m = tetherMetrics.current;
    if (!m) return;
    if (held.current) {
      // While held the pointer owns the translation, but the orientation
      // tracks the live chain — anchor to yellow, set directly — so the phone
      // rotates with the yellow instead of keeping its grab pose. The knob
      // itself lags the drag slightly, which is what keeps this loop stable.
      yaw.position.copy(dragPos);
      // The chain itself has a hard per-link stretch limit of 1.35x its rest
      // spacing. The old 6x phone envelope let the phone move far beyond what
      // the chain could physically resolve, which is why the tail and the next
      // ring visibly separated. Keep the drag envelope aligned with the chain's
      // actual limit instead of inventing a second, much larger limit.
      if (m) {
        scratchTetherDelta.copy(yaw.position).sub(m.anchorWorld);
        const span = scratchTetherDelta.length();
        // The drag envelope follows the chain's own backstop, so the pull can
        // open the rings right up to their physical limit and no further.
        const maxSpan = Math.max(m.reachWorld * MAX_STRETCH, 0.5);
        if (span > maxSpan && span > 1e-6) {
          yaw.position.copy(m.anchorWorld).addScaledVector(scratchTetherDelta.divideScalar(span), maxSpan);
        }
      }

      // The phone is a rigid assembly. Do not derive its angle from the lagging
      // chain endpoint: that made the phone rotate as the simulated tail caught
      // up. Its current angle stays fixed while it is dragged.
      yaw.updateMatrixWorld(true);

      // Pin the actual chain tail to the rigid assembly. The chain is then
      // responsible for resolving the distance between this tail and its
      // neighbour; ClayOne only supplies the attachment point.
      dragPinVec.copy(yaw.position);
      dragPin.current = dragPinVec;
      // Report while held: the pull itself drives the scramble, and the
      // release eases it back to 0 below.
      reportPull(yaw.position, m, lastPullRef, onPullRef);
      return;
    }
    // Free: nobody holds it, the tail swings on its own.
    dragPin.current = null;
    yellow.copy(m.knobWorld);
    anchor.copy(m.anchorWorld);
    outward.copy(yellow).sub(anchor);
    if (outward.lengthSq() < 1e-8) outward.set(0, 0, 1); else outward.normalize();
    q.setFromUnitVectors(Z_AXIS, outward);
    if (returning.current) {
      // Ease back onto the live track, then lock on. Fast: no lingering drift.
      const k = 1 - Math.pow(0.0000005, dt);
      yaw.position.lerp(yellow, k);
      yaw.quaternion.slerp(q, k);
      if (yaw.position.distanceToSquared(yellow) < 1e-6) returning.current = false;
    } else {
      yaw.position.copy(yellow);
      yaw.quaternion.copy(q);
    }
    yaw.updateMatrixWorld(true);
    // Free or returning: the eased position drives the progress back down,
    // which unwinds the scramble until settling at 0 clears it.
    reportPull(yaw.position, m, lastPullRef, onPullRef);
    // Yellow is the origin. Red is exactly tangent to it along the outward axis.
    redGroup.position.set(0, 0, YAW_RADIUS + RED_RADIUS);
    // The phone root is another child of the same rigid frame. It therefore has
    // no independent world transform and can never drift away from the YAW.
    // Without the clasp balls the red radius drops out, so the phone sits
    // right beside the tail ring instead of floating past a hidden ball.
    phoneRoot.position.set(0, 0, YAW_RADIUS + (SHOW_CLASP_BALLS ? RED_RADIUS : 0) + PHONE_FROM_RED);
    phoneRoot.quaternion.copy(phoneSpin);
  });

  return <group><primitive object={yaw} /><PhoneModel scene={scene} scale={modelScale} yawGroup={phoneRoot} /></group>;
}

function TetherFade({ children }: { children: ReactNode }) {
  const ref = useRef<THREE.Group>(null);
  const age = useRef(0);
  useFrame((_, delta) => {
    age.current += delta;
    const t = Math.min(age.current / 0.5, 1);
    ref.current?.scale.setScalar(Math.max(t * t * (3 - 2 * t), 1e-4));
  });
  return <group ref={ref}>{children}</group>;
}

function ChainTether() {
  const pointer = useMemo(() => createPointerState(), []);
  const groupRef = useRef<THREE.Group>(null);
  const onPullRef = useRef<((progress: number) => void) | undefined>();
  const lastPullRef = useRef(0);
  return <group position={[0, 2.2, 2.2]} rotation-x={-Math.PI / 2}>
    <StudioEnvironment />
    <Suspense fallback={null}>
      <TetherFade>
      <Chain modelUrl="/3D/ring.glb" color="#2A8CFF"           scale={1.0} offset={[0,0,0]} opacity={1}           linkCount={6}
        pointer={pointer as PointerState} groupRef={groupRef} onPullRef={onPullRef} lastPullRef={lastPullRef}
        anchorOverride={[0,0,0]} trackPointer dithered shadows
        tailPinWorld={dragPin}
        confineWorld={{ min: new THREE.Vector3(-1.85,0.15,-1.85), max: new THREE.Vector3(1.85,3.85,Infinity) }}
        beadIterations={5} metricsRef={tetherMetrics} tailKnobColor={SHOW_CLASP_BALLS ? "#F5C518" : undefined} />
      </TetherFade>
    </Suspense>
  </group>;
}

export function ClayRoomScene({ onPull }: { onPull?: (progress: number) => void }) {
  // Latest callback without re-subscribing the frame loop to it.
  const onPullRef = useRef(onPull);
  onPullRef.current = onPull;
  const lastPullRef = useRef(0);
  const roomRef = useRef<THREE.Mesh>(null);
  return (
    <group>
      <ClayRoomShell meshRef={roomRef} />
      <HeroAssembly onPullRef={onPullRef} lastPullRef={lastPullRef} />
      <ChainTether />
      {/* The Hero's outline: black + white borders dilated from one silhouette. */}
      <ScreenOutline exclude={[roomRef]} bandPx={22} corePx={7} />
    </group>
  );
}

useGLTF.preload(NOKIA_URL);
