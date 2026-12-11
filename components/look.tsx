"use client";

// How the 3D view looks: studio lighting, shadows, surfaces and lens effects. Nothing here simulates.
import { Environment, RoundedBox, useTexture } from "@react-three/drei";
import { Bloom, DepthOfField, EffectComposer, N8AO, SMAA, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { Component, useMemo, type ReactNode } from "react";
import * as THREE from "three";
import type { SceneGeom } from "@/lib/api";

/** Surface finishes by MuJoCo material name (backend/reenact/sim/look.py and the arm's own model). */
const FINISH: Record<string, THREE.MeshPhysicalMaterialParameters> = {
  linkgray: { metalness: 1, roughness: 0.32 }, // the arm's aluminum tubes
  jointgray: { metalness: 0.9, roughness: 0.5 },
  black: { roughness: 0.6 },
  urblue: { roughness: 0.35, clearcoat: 0.5, clearcoatRoughness: 0.3 },
  steel: { metalness: 0.6, roughness: 0.55 }, // the table's powder-coated frame
  aluminum: { metalness: 1, roughness: 0.38 }, // a laptop's bead-blasted shell
  trackpad: { metalness: 0.6, roughness: 0.22 }, // glass over the same metal
  well: { roughness: 0.9 },
  keys: { roughness: 0.65 },
  bezel: { roughness: 0.08, clearcoat: 1 }, // black glass
  screen: { roughness: 0.3, envMapIntensity: 0.35, emissive: "#1e2430", emissiveIntensity: 0.9 }, // a lit laptop screen, showing an editor: its own light, not the room's reflection, is what shows
  panel: { roughness: 0.3, envMapIntensity: 0.35, emissive: "#161b25", emissiveIntensity: 0.9 }, // the editor's file list
  glyphs: { roughness: 0.6, envMapIntensity: 0.2, emissive: "#8d97a8", emissiveIntensity: 0.8 },
  accent: { roughness: 0.6, envMapIntensity: 0.2, emissive: "#4fae8c", emissiveIntensity: 0.8 },
  ceramic: { roughness: 0.15, clearcoat: 1 },
  coffee: { roughness: 0.05 },
  paper: { roughness: 0.95 },
  cover: { roughness: 0.8 },
  pen: { roughness: 0.3, clearcoat: 0.6 },
  legend: { roughness: 0.7 }, // printed letters on the keys; unlit, so they do not sparkle from across the room
  bolt: { metalness: 1, roughness: 0.3 }, // zinc-plated steel
  anodized: { metalness: 0.9, roughness: 0.45 }, // the gripper's housing
  cabinet: { metalness: 0.3, roughness: 0.5 }, // the control box's painted sheet steel
  stop: { roughness: 0.25, clearcoat: 0.6 },
  banding: { roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.4 }, // the solid wood strip around the table's edge
};
const PLASTIC: THREE.MeshPhysicalMaterialParameters = { roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.4 };
const NORMAL = new THREE.Vector2(0.6, 0.6);
const GRAIN_PER_METER = 1; // how many times the wood texture repeats per meter; sim/look.py uses the same number

/** Shows the fallback if anything inside fails, such as a texture that will not load, so the page keeps working. */
class Safe extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render = () => (this.state.failed ? this.props.fallback : this.props.children);
}

function Wood() {
  const maps = useTexture({ map: "/look/wood_diff.jpg", normalMap: "/look/wood_nor_gl.jpg", roughnessMap: "/look/wood_rough.jpg" });
  const tiled = useMemo(() => {
    const out = {} as typeof maps;
    for (const key of Object.keys(maps) as (keyof typeof maps)[]) {
      const texture = maps[key].clone();
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.rotation = Math.PI / 2; // the grain runs along the table's long side
      texture.repeat.set(GRAIN_PER_METER, GRAIN_PER_METER); // the box's texture coordinates are already in meters
      texture.anisotropy = 16;
      out[key] = texture;
    }
    out.map.colorSpace = THREE.SRGBColorSpace;
    return out;
  }, [maps]);
  return <meshPhysicalMaterial {...tiled} normalScale={NORMAL} clearcoat={0.35} clearcoatRoughness={0.35} />; // oiled oak: the grain shows through a thin sheen
}

/** The material for one geom: wood for the table, a finish by name for the arm, colored plastic otherwise. */
export function Surface({ geom }: { geom: SceneGeom }) {
  const [r, g, b, a] = geom.rgba;
  const finish = (geom.material && FINISH[geom.material]) || PLASTIC;
  const plain = <meshPhysicalMaterial color={new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace)} transparent={a < 1} opacity={a} {...finish} />;
  if (geom.material !== "wood") return plain;
  return (
    <Safe fallback={<meshPhysicalMaterial color="#b98d5f" roughness={0.6} />}>
      <Wood />
    </Safe>
  );
}

/** A box with slightly rounded edges, which catch the light the way real edges do. */
export function Box({ size, children }: { size: number[]; children: ReactNode }) {
  const [x, y, z] = size.map((half) => half * 2);
  return (
    <RoundedBox args={[x, y, z]} radius={Math.min(0.003, Math.min(x, y, z) * 0.25)} smoothness={3} castShadow receiveShadow>
      {children}
    </RoundedBox>
  );
}

const ROOM_TURN = -1.2; // radians; which way the photographed room that lights the scene faces
const FLOOR = -0.75; // the table top is at height 0

const STUDIO = "#ffffff"; // the studio's backdrop; the lens turns it into the page's ground color

/**
 * A plain backdrop and a floor that shows only shadows, so the table stands on the page itself.
 * The path tracer cannot draw a shadow-only floor, so when traced the floor is plain white and the shadows on it are real.
 */
function Studio({ traced }: { traced: boolean }) {
  return (
    <>
      <color attach="background" args={[STUDIO]} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, FLOOR + 0.001, 0]} receiveShadow>
        <planeGeometry args={[12, 12]} />
        {traced ? <meshStandardMaterial color={STUDIO} roughness={1} /> : <shadowMaterial transparent opacity={0.16} />}
      </mesh>
    </>
  );
}

/**
 * The studio: a plain backdrop, lit by a photographed room that is not shown, plus one window-like light that casts the shadows.
 * The light covers the whole table's shadow, since the bare floor shows all of it. `shadow` is its map's size in pixels.
 */
export function Lighting({ traced = false, shadow = 4096 }: { traced?: boolean; shadow?: number }) {
  return (
    <>
      <Safe fallback={<><ambientLight intensity={1.5} /><color attach="background" args={["#f0f0f0"]} /></>}>
        <Environment files="/look/room_1k.hdr" environmentIntensity={0.9} environmentRotation={[0, ROOM_TURN, 0]} />
        <Studio traced={traced} />
      </Safe>
      <directionalLight position={[-1.6, 2.4, -0.6]} intensity={3.5} color="#fff3e2" castShadow
        shadow-mapSize={[shadow, shadow]} shadow-bias={-0.0002} shadow-normalBias={0.01} shadow-radius={6}>
        <orthographicCamera attach="shadow-camera" args={[-2.6, 2.6, 2.6, -2.6, 0.5, 8]} />
      </directionalLight>
    </>
  );
}

/**
 * What a camera adds: contact shading, a little glow and blur. Neutral tone mapping and no vignette keep the backdrop even and bright.
 * `lite` leaves out the blur and glow, which cost the most, for a device that cannot keep up.
 */
export function Lens({ focus, lite = false }: { focus: [number, number, number]; lite?: boolean }) {
  return (
    <Safe fallback={null}>
      <EffectComposer multisampling={0}>
        <N8AO aoRadius={0.06} distanceFalloff={0.5} intensity={2.5} halfRes />
        {!lite && <DepthOfField target={focus} worldFocusRange={1.6} bokehScale={2} />}
        {!lite && <Bloom intensity={0.15} luminanceThreshold={1.2} mipmapBlur />}
                <ToneMapping mode={ToneMappingMode.NEUTRAL} />
        <SMAA />
      </EffectComposer>
    </Safe>
  );
}
