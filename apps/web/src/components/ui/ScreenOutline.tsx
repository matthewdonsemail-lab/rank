import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";

/**
 * The Hero's outline, for a scene that is not a transparent canvas.
 *
 * How the Hero does it (DitheringPass.tsx): the whole frame is rendered, and a
 * post pass asks, for every EMPTY pixel, "is any chain pixel within R pixels of
 * me?" (`nearSubject`, a ring of probes = a morphological dilation of the alpha
 * silhouette). Within 28px -> black. Within 9px -> white, painted on top.
 * Nothing is ever positioned or scaled, so black, white and blue are derived
 * from ONE silhouette by construction, and holes/overlaps/bends all behave.
 *
 * The Hero can run that over the whole frame because its canvas is transparent.
 * ClayRoom has an opaque room behind the objects, so the frame's alpha is 1
 * everywhere. This component does the same dilation against a separate mask:
 *
 *   1. Render the scene into an offscreen target with every material replaced
 *      by flat white and the room hidden -> alpha is exactly the silhouette of
 *      the phone + tether (+ balls), same camera, same frame.
 *   2. Draw a fullscreen quad after the normal render that runs `nearSubject`
 *      against that mask and paints black/white only where the mask is empty.
 *
 * Step 1 runs from the quad's onBeforeRender, i.e. in the middle of the main
 * render after the simulation has already moved this frame, so the mask can
 * never lag the objects. (Same pattern three's Reflector/Water use.) No render
 * loop is taken over and no post-processing composer is added.
 */

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uMask;
uniform vec2 uResolution;
uniform float uBand;
uniform float uCore;
uniform vec3 uBandColor;
uniform vec3 uCoreColor;
varying vec2 vUv;

const int OUTLINE_SAMPLES = 12;

// Same idea as the Hero's nearSubject(): is the subject within \`radius\` device
// pixels of this pixel in any direction? Several rings, so a subject closer than
// the radius is still found and thin shapes cannot slip between probes.
float nearSubject(vec2 uv, float radius) {
  vec2 texel = 1.0 / uResolution;
  for (int r = 0; r < 3; r++) {
    float ringRadius = radius * (0.4 + 0.3 * float(r));
    for (int i = 0; i < OUTLINE_SAMPLES; i++) {
      float angle = (float(i) + 0.5) / float(OUTLINE_SAMPLES) * 6.2831853;
      vec2 offset = vec2(cos(angle), sin(angle)) * ringRadius * texel;
      if (texture2D(uMask, uv + offset).a > 0.5) return 1.0;
    }
  }
  return 0.0;
}

void main() {
  // Only outside the silhouette, like the Hero: the stroke never touches the
  // objects themselves.
  if (texture2D(uMask, vUv).a > 0.5) discard;
  if (nearSubject(vUv, uBand) < 0.5) discard;
  // Painted last, so the core sits on top of the band it is cut from.
  vec3 color = nearSubject(vUv, uCore) > 0.5 ? uCoreColor : uBandColor;
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}
`;

export interface ScreenOutlineProps {
  /** Objects that must not appear in the silhouette (the room). */
  exclude?: RefObject<THREE.Object3D>[];
  /** Outer (black) reach, in CSS pixels from the silhouette. */
  bandPx?: number;
  /** Inner (white) reach, in CSS pixels. Must be smaller than bandPx. */
  corePx?: number;
  bandColor?: string;
  coreColor?: string;
}

const scratchSize = new THREE.Vector2();
const scratchClear = new THREE.Color();

export function ScreenOutline({
  exclude = [],
  bandPx = 14,
  corePx = 5,
  bandColor = "#0A0A0C",
  coreColor = "#FFFFFF",
}: ScreenOutlineProps) {
  const meshRef = useRef<THREE.Mesh>(null);
  const settings = useRef({ exclude, bandPx, corePx });
  settings.current = { exclude, bandPx, corePx };

  const target = useMemo(() => new THREE.WebGLRenderTarget(2, 2, { samples: 4, depthBuffer: true }), []);
  const maskMaterial = useMemo(() => new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }), []);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: {
          uMask: { value: target.texture },
          uResolution: { value: new THREE.Vector2(2, 2) },
          uBand: { value: 0 },
          uCore: { value: 0 },
          uBandColor: { value: new THREE.Color(bandColor) },
          uCoreColor: { value: new THREE.Color(coreColor) },
        },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target],
  );

  useEffect(() => {
    material.uniforms.uBandColor.value.set(bandColor);
    material.uniforms.uCoreColor.value.set(coreColor);
  }, [material, bandColor, coreColor]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return undefined;
    // The quad is not a thing the pointer can hit.
    mesh.raycast = () => {};
    let busy = false;
    mesh.onBeforeRender = (renderer, scene, camera) => {
      if (busy) return;
      busy = true;

      renderer.getDrawingBufferSize(scratchSize);
      if (target.width !== scratchSize.x || target.height !== scratchSize.y) target.setSize(scratchSize.x, scratchSize.y);
      const dpr = renderer.getPixelRatio();
      material.uniforms.uResolution.value.copy(scratchSize);
      material.uniforms.uBand.value = settings.current.bandPx * dpr;
      material.uniforms.uCore.value = settings.current.corePx * dpr;

      const prevTarget = renderer.getRenderTarget();
      const prevShadow = renderer.shadowMap.autoUpdate;
      const prevBackground = scene.background;
      const prevOverride = scene.overrideMaterial;
      renderer.getClearColor(scratchClear);
      const prevClearAlpha = renderer.getClearAlpha();
      const prevClearHex = scratchClear.getHex();

      const hidden = [mesh as THREE.Object3D, ...settings.current.exclude.map((ref) => ref.current)].filter(
        (object): object is THREE.Object3D => !!object,
      );
      const wasVisible = hidden.map((object) => object.visible);
      for (const object of hidden) object.visible = false;

      renderer.shadowMap.autoUpdate = false;
      scene.background = null;
      scene.overrideMaterial = maskMaterial;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(target);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear();
      renderer.render(scene, camera);

      scene.overrideMaterial = prevOverride;
      scene.background = prevBackground;
      renderer.shadowMap.autoUpdate = prevShadow;
      renderer.setClearColor(prevClearHex, prevClearAlpha);
      renderer.setRenderTarget(prevTarget);
      hidden.forEach((object, index) => { object.visible = wasVisible[index]; });
      busy = false;
    };
    return () => { mesh.onBeforeRender = () => {}; };
  }, [target, material, maskMaterial]);

  useEffect(() => () => { target.dispose(); maskMaterial.dispose(); material.dispose(); }, [target, maskMaterial, material]);

  // Last in the draw order: it only paints empty pixels, so it never covers an
  // object, and it must not be culled (its vertices ignore the camera).
  return (
    <mesh ref={meshRef} frustumCulled={false} renderOrder={1000} material={material}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  );
}
