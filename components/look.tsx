"use client";

// How the 3D view looks: room lighting, shadows, surfaces and lens effects. Nothing here simulates.
import { Environment, RoundedBox, useTexture } from "@react-three/drei";
import { Bloom, DepthOfField, EffectComposer, N8AO, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { Component, useMemo, type ReactNode } from "react";
import * as THREE from "three";
import { GroundedSkybox } from "three/addons/objects/GroundedSkybox.js";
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
  screen: { roughness: 0.08, clearcoat: 1, emissive: "#1b2230", emissiveIntensity: 0.6 }, // a lit laptop screen, showing an editor
  glyphs: { emissive: "#aeb9c9", emissiveIntensity: 0.9 },
  accent: { emissive: "#3fc08f", emissiveIntensity: 0.9 },
  ceramic: { roughness: 0.15, clearcoat: 1 },
  coffee: { roughness: 0.05 },
  paper: { roughness: 0.95 },
  cover: { roughness: 0.8 },
  pen: { roughness: 0.3, clearcoat: 0.6 },
  legend: { emissive: "#c9d2de", emissiveIntensity: 0.5 }, // backlit letters on the keys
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

const ROOM_TURN = -1.2; // radians; which way the photographed room faces
const FLOOR = -0.75; // the table top is at height 0
const PHOTO_HEIGHT = 1.5; // how high above the floor the room photo was taken

/** The photographed room around the table. Its floor is projected flat, so the table stands on it. */
function Room({ traced }: { traced: boolean }) {
  const photo = useTexture("/look/room_4k.jpg", (texture) => void (texture.colorSpace = THREE.SRGBColorSpace));
  const room = useMemo(() => {
    // The room glows with its own photo. When path traced, that glow is also what lights the scene.
    const glow = new THREE.MeshStandardMaterial({ color: 0, roughness: 1, emissive: 0xffffff, emissiveMap: photo });
    const mesh = new THREE.Mesh(new GroundedSkybox(photo, PHOTO_HEIGHT, 30).geometry, glow);
    mesh.position.y = FLOOR + PHOTO_HEIGHT;
    mesh.rotation.y = ROOM_TURN;
    return mesh;
  }, [photo]);
  return (
    <>
      <primitive object={room} />
      {/* The photo's floor cannot receive drawn shadows, so an invisible floor catches them. */}
      {!traced && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, FLOOR + 0.001, 0]} receiveShadow>
          <planeGeometry args={[8, 8]} />
          <shadowMaterial transparent opacity={0.45} />
        </mesh>
      )}
    </>
  );
}

const STUDIO = "#ffffff"; // the studio's backdrop; the lens turns it into the page's ground color

/** A plain backdrop and a floor that shows only shadows, so the table stands on the page itself. */
function Studio() {
  return (
    <>
      <color attach="background" args={[STUDIO]} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, FLOOR + 0.001, 0]} receiveShadow>
        <planeGeometry args={[12, 12]} />
        <shadowMaterial transparent opacity={0.16} />
      </mesh>
    </>
  );
}

/**
 * A photographed room to stand in and be lit by, plus one window-like light that casts the shadows.
 * With `studio` the room still lights the scene but is not shown: the backdrop is plain.
 */
export function Lighting({ traced = false, studio = false }: { traced?: boolean; studio?: boolean }) {
  return (
    <>
      <Safe fallback={<><ambientLight intensity={1.5} /><color attach="background" args={["#F4F6F3"]} /></>}>
        <Environment files="/look/room_1k.hdr" environmentIntensity={0.9} environmentRotation={[0, ROOM_TURN, 0]} />
        {studio ? <Studio /> : <Room traced={traced} />}
      </Safe>
      <directionalLight position={[-1.6, 2.4, -0.6]} intensity={3.5} color="#fff3e2" castShadow
        shadow-mapSize={studio ? [4096, 4096] : [2048, 2048]} shadow-bias={-0.0002} shadow-normalBias={0.01} shadow-radius={6}>
        {/* The studio's bare floor shows the whole table's shadow, so the light has to cover more ground. */}
        <orthographicCamera attach="shadow-camera" args={studio ? [-2.6, 2.6, 2.6, -2.6, 0.5, 8] : [-1.6, 1.6, 1.6, -1.6, 0.5, 7]} />
      </directionalLight>
    </>
  );
}

/**
 * What a camera adds: contact shading, a little glow and blur, and filmic color. In the studio the backdrop stays even and bright.
 * `lite` leaves out the blur and glow, which cost the most, for a device that cannot keep up.
 */
export function Lens({ focus, studio = false, lite = false }: { focus: [number, number, number]; studio?: boolean; lite?: boolean }) {
  return (
    <Safe fallback={null}>
      <EffectComposer multisampling={0}>
        <N8AO aoRadius={0.06} distanceFalloff={0.5} intensity={2.5} halfRes />
        {!lite && <DepthOfField target={focus} worldFocusRange={1.6} bokehScale={2} />}
        {!lite && <Bloom intensity={0.15} luminanceThreshold={1.2} mipmapBlur />}
        <Vignette darkness={studio ? 0 : 0.35} offset={0.3} />
        <ToneMapping mode={studio ? ToneMappingMode.NEUTRAL : ToneMappingMode.ACES_FILMIC} />
        <SMAA />
      </EffectComposer>
    </Safe>
  );
}
