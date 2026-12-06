"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import { Clapperboard } from "lucide-react";
import { lazy, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { api, type SceneGeom, type SceneGeometry } from "@/lib/api";
import { Box, Lens, Lighting, Surface } from "./look";
import { Button } from "./ui";

const Cinematic = lazy(() => import("./Cinematic")); // the path tracer is loaded only when asked for

type Loaded = { scene: SceneGeometry; geometries: THREE.BufferGeometry[] };

const cache = new Map<number, Promise<Loaded>>();

/** A scene's geometry and meshes come from the backend's MuJoCo model, once per scene. */
function loadScene(id: number): Promise<Loaded> {
  const cached = cache.get(id);
  if (cached) return cached;
  const loading = Promise.all([api.geometry(id), api.meshes(id)]).then(([scene, buffer]) => {
    const verts = new Float32Array(buffer, 0, scene.n_verts * 3);
    const faces = new Uint32Array(buffer, scene.n_verts * 12, scene.n_faces * 3);
    const geometries = scene.meshes.map((mesh) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(verts.slice(mesh.vert_start * 3, (mesh.vert_start + mesh.vert_count) * 3), 3));
      geometry.setIndex(new THREE.BufferAttribute(faces.slice(mesh.face_start * 3, (mesh.face_start + mesh.face_count) * 3), 1));
      geometry.computeVertexNormals();
      return geometry;
    });
    return { scene, geometries };
  });
  cache.set(id, loading);
  loading.catch(() => cache.delete(id));
  return loading;
}

// MuJoCo quaternions are (w, x, y, z); three.js wants (x, y, z, w).
const quat = (q: number[]) => new THREE.Quaternion(q[1], q[2], q[3], q[0]);
const TARGET: [number, number, number] = [0, 0.14, -0.3]; // what the camera looks at and focuses on
const UPRIGHT = new THREE.Euler(Math.PI / 2, 0, 0); // three's cylinders lie along y; MuJoCo's along z

function Geom({ geom, geometries }: { geom: SceneGeom; geometries: THREE.BufferGeometry[] }) {
  const material = <Surface geom={geom} />;
  const common = { position: new THREE.Vector3(...geom.pos), quaternion: quat(geom.quat) };
  if (geom.type === "mesh" && geom.mesh !== null) {
    return (
      <mesh {...common} geometry={geometries[geom.mesh]} castShadow receiveShadow>
        {material}
      </mesh>
    );
  }
  if (geom.type === "box") {
    return (
      <group {...common}>
        <Box size={geom.size}>{material}</Box>
      </group>
    );
  }
  const [sx, sy] = geom.size;
  return (
    <group {...common}>
      <mesh rotation={geom.type === "sphere" ? undefined : UPRIGHT} castShadow receiveShadow>
        {geom.type === "sphere" && <sphereGeometry args={[sx, 32, 24]} />}
        {geom.type === "cylinder" && <cylinderGeometry args={[sx, sx, sy * 2, 48]} />}
        {geom.type === "capsule" && <capsuleGeometry args={[sx, sy * 2, 8, 24]} />}
        {material}
      </mesh>
    </group>
  );
}

/** Moves each body to the pose in `poses` (7 floats per body: position, then quaternion w x y z). */
function Bodies({ loaded, poses }: { loaded: Loaded; poses: RefObject<Float32Array | null> }) {
  const groups = useRef<(THREE.Group | null)[]>([]);
  const byBody = useMemo(() => {
    const map = new Map<number, SceneGeom[]>();
    for (const geom of loaded.scene.geoms) map.set(geom.body, [...(map.get(geom.body) ?? []), geom]);
    return [...map.entries()];
  }, [loaded]);

  useFrame(() => {
    const p = poses.current;
    if (!p) return;
    byBody.forEach(([body], i) => {
      const group = groups.current[i];
      const o = body * 7;
      if (!group || o + 7 > p.length) return;
      group.position.set(p[o], p[o + 1], p[o + 2]);
      group.quaternion.set(p[o + 4], p[o + 5], p[o + 6], p[o + 3]);
    });
  });

  return (
    <>
      {byBody.map(([body, geoms], i) => (
        <group key={body} ref={(el) => void (groups.current[i] = el)}>
          {geoms.map((geom, j) => (
            <Geom key={j} geom={geom} geometries={loaded.geometries} />
          ))}
        </group>
      ))}
    </>
  );
}

/** Hands back one picture of the view, taken once the scene has been drawn in place. */
function Still({ poses, onStill }: { poses: RefObject<Float32Array | null>; onStill: (url: string) => void }) {
  const frames = useRef(0);
  // After the lens effects (priority 1) have drawn this frame, so the canvas holds the finished picture.
  useFrame(({ gl, size }) => {
    const canvas = gl.domElement;
    if (!poses.current || canvas.width < Math.floor(size.width)) return; // not placed yet, or not yet sized to its box
    if (++frames.current === 30) onStill(canvas.toDataURL("image/jpeg", 0.9));
  }, 2);
  return null;
}

/** The 3D view. It draws whatever poses the backend's simulator produced; it simulates nothing. */
/** Pass `cinematic` to choose the view from outside. Without it, the scene shows its own Cinematic button. */
export default function BenchScene(props: { sceneId: number; poses: RefObject<Float32Array | null>; interactive?: boolean; cinematic?: boolean; onStill?: (url: string) => void }) {
  const { sceneId, poses, interactive = true, onStill } = props;
  const [state, setState] = useState<{ id: number; loaded: Loaded } | null>(null);
  const loaded = state?.id === sceneId ? state.loaded : null; // never draw one scene with another's poses
  const [error, setError] = useState<string | null>(null);
  const [own, setCinematic] = useState(false);
  const cinematic = props.cinematic ?? own;
  useEffect(() => {
    let cancelled = false;
    loadScene(sceneId).then(
      (l) => !cancelled && setState({ id: sceneId, loaded: l }),
      (e: Error) => !cancelled && setError(e.message),
    );
    return () => void (cancelled = true);
  }, [sceneId]);

  if (error) return <div className="grid h-full place-items-center p-6 text-center text-sm text-fail">{error}</div>;
  if (!loaded) return <div className="grid h-full place-items-center text-sm text-muted">Loading the scene…</div>;

  return (
    <div className="relative h-full">
      <Canvas camera={{ position: [0.75, 0.8, -1.55], fov: 38 }} dpr={[1, 2]} shadows="percentage" onCreated={({ camera }) => camera.lookAt(...TARGET)}>
        <Lighting traced={cinematic} />
        {/* The simulator is z-up; three.js is y-up. */}
        <group rotation={[-Math.PI / 2, 0, 0]}>
          <Bodies loaded={loaded} poses={poses} />
        </group>
        {cinematic ? <Cinematic poses={poses} /> : <Lens focus={TARGET} />}
        {onStill && <Still poses={poses} onStill={onStill} />}
        {interactive && <OrbitControls makeDefault target={TARGET} maxPolarAngle={Math.PI / 2.05} minDistance={0.5} maxDistance={2.5} />}
      </Canvas>
      {interactive && props.cinematic === undefined && (
        <Button size="sm" className="absolute top-5.5 right-4 shadow-float" aria-pressed={cinematic} onClick={() => setCinematic(!cinematic)}>
          <Clapperboard size={16} /> {cinematic ? "Back to live view" : "Cinematic"}
        </Button>
      )}
    </div>
  );
}
