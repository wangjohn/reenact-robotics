"use client";

import { OrbitControls, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Clapperboard } from "lucide-react";
import { lazy, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import * as THREE from "three";
import { api, type SceneGeom, type SceneGeometry } from "@/lib/api";
import type { Move } from "@/lib/describe";
import { Box, Lens, Lighting, Surface } from "./look";
import { Button } from "./ui";

const Cinematic = lazy(() => import("./Cinematic")); // the path tracer is loaded only when asked for

type Loaded = { scene: SceneGeometry; geometries: THREE.BufferGeometry[] };

const cache = new Map<number | string, Promise<Loaded>>();
const built = new Map<string, Promise<THREE.BufferGeometry[]>>(); // meshes by file, shared by every scene that uses them
const file = (url: string) => fetch(url).then((r) => (r.ok ? r : Promise.reject(new Error("The scene did not load."))));

/** Turns the backend's mesh bytes into geometries: positions, normals, then faces (see shaded_meshes in backend/reenact/viewer.py). */
function build(scene: SceneGeometry, buffer: ArrayBuffer): THREE.BufferGeometry[] {
  const positions = new Float32Array(buffer, 0, scene.n_verts * 3);
  const normals = new Int8Array(buffer, scene.n_verts * 12, scene.n_verts * 3);
  const faces = new Uint32Array(buffer, scene.n_verts * 12 + Math.ceil((scene.n_verts * 3) / 4) * 4, scene.n_faces * 3);
  return scene.meshes.map((mesh) => {
    const geometry = new THREE.BufferGeometry();
    const verts = [mesh.vert_start * 3, (mesh.vert_start + mesh.vert_count) * 3] as const;
    geometry.setAttribute("position", new THREE.BufferAttribute(positions.subarray(...verts), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(normals.subarray(...verts), 3, true)); // -127..127 stands for -1..1
    geometry.setIndex(new THREE.BufferAttribute(faces.subarray(mesh.face_start * 3, (mesh.face_start + mesh.face_count) * 3), 1));
    return geometry;
  });
}

/** A scene's meshes, by the file it shares with every scene that has the same ones. A backend that has just restarted may not know the name yet: then by scene. */
function meshesOf(id: number, scene: SceneGeometry): Promise<THREE.BufferGeometry[]> {
  const name = scene.mesh_file;
  const known = built.get(name);
  if (known) return known;
  const loading = api.meshFile(name).catch(() => api.meshes(id)).then((buffer) => build(scene, buffer));
  built.set(name, loading);
  loading.catch(() => built.delete(name));
  return loading;
}

/**
 * A scene's geometry and meshes come from the backend's MuJoCo model, once per scene.
 * A string is a folder of the same two answers saved as files, for a page with no backend to ask.
 */
function loadScene(id: number | string): Promise<Loaded> {
  const cached = cache.get(id);
  if (cached) return cached;
  const loading =
    typeof id === "number"
      ? api.geometry(id).then(async (scene) => ({ scene, geometries: await meshesOf(id, scene) }))
      : Promise.all([file(`${id}/geometry.json`).then((r) => r.json() as Promise<SceneGeometry>), file(`${id}/meshes.bin`).then((r) => r.arrayBuffer())])
          .then(([scene, buffer]) => ({ scene, geometries: build(scene, buffer) }));
  cache.set(id, loading);
  loading.catch(() => cache.delete(id));
  return loading;
}

// MuJoCo quaternions are (w, x, y, z); three.js wants (x, y, z, w).
const quat = (q: number[]) => new THREE.Quaternion(q[1], q[2], q[3], q[0]);
const TARGET: [number, number, number] = [0, 0.14, -0.3]; // what the camera looks at and focuses on
const TABLE_TARGET: [number, number, number] = [0, 0.04, -0.47]; // the middle of where objects may sit
const TABLE_CAMERA: [number, number, number] = [0.5, 0.78, -1.62];
// The usual view takes in the robot and the whole table. A skill's picture comes in close on the objects, where the task is.
const VIEWS = {
  bench: { camera: [0.75, 0.8, -1.55], target: TARGET, fov: 38 },
  table: { camera: TABLE_CAMERA, target: TABLE_TARGET, fov: 30 },
} satisfies Record<string, { camera: [number, number, number]; target: [number, number, number]; fov: number }>;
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

/** Where a dragged thing may go: the table's top, in meters (the same limits the backend checks). */
const TABLE = { x: [-0.55, 0.55], y: [0.2, 0.75] } as const;
const LIFT = 0.04;
const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));

/** Tells the page where a thing was dragged. Resolves false if it cannot go there, and the thing goes back. */
export type OnMove = (move: Move) => Promise<boolean>;

/**
 * Moves each body to the pose in `poses` (7 floats per body: position, then quaternion w x y z).
 * With `onMove`, a thing can be dragged across the table, onto another thing or into a bin.
 * It stays where it was dropped until new poses come in (the moved scene's rest pose, or a run), so it never jumps back while the page saves the move.
 */
function Bodies({ loaded, poses, onMove }: { loaded: Loaded; poses: RefObject<Float32Array | null>; onMove?: OnMove }) {
  const groups = useRef<(THREE.Group | null)[]>([]);
  const byBody = useMemo(() => {
    const map = new Map<number, SceneGeom[]>();
    for (const geom of loaded.scene.geoms) map.set(geom.body, [...(map.get(geom.body) ?? []), geom]);
    return [...map.entries()];
  }, [loaded]);
  const things = useMemo(() => new Set(loaded.scene.things ?? []), [loaded]);
  const moved = useRef(new Map<number, [number, number]>()); // body: where it was dropped, on the table
  const dropped = useRef<Float32Array | null>(null); // the poses the drops were made over: new poses replace them
  const drag = useRef<{ body: number; i: number; plane: THREE.Plane; offset: THREE.Vector3; from: [number, number] } | null>(null);
  const controls = useThree((state) => state.controls) as unknown as { enabled: boolean } | null;
  const [hover, setHover] = useState(false);

  useEffect(() => {
    document.body.style.cursor = drag.current ? "grabbing" : hover ? "grab" : "";
    return () => void (document.body.style.cursor = "");
  }, [hover]);

  useFrame(() => {
    const p = poses.current;
    if (!p) return;
    if (p !== dropped.current) moved.current.clear(); // new poses show where things really are
    byBody.forEach(([body], i) => {
      const group = groups.current[i];
      const o = body * 7;
      if (!group || o + 7 > p.length) return;
      const drop = moved.current.get(body);
      const lift = drag.current?.body === body ? LIFT : 0; // held up while dragged, so it can pass over other things
      group.position.set(drop?.[0] ?? p[o], drop?.[1] ?? p[o + 1], p[o + 2] + lift);
      group.quaternion.set(p[o + 4], p[o + 5], p[o + 6], p[o + 3]);
    });
  });

  // The pointer slides the thing across a level plane through its middle, keeping the spot where it was grabbed under the pointer.
  const onTable = (e: ThreeEvent<PointerEvent>) => {
    const d = drag.current!;
    const hit = e.ray.intersectPlane(d.plane, new THREE.Vector3());
    const group = groups.current[d.i];
    if (!hit || !group?.parent) return null;
    const local = group.parent.worldToLocal(hit.add(d.offset));
    return [clamp(local.x, TABLE.x), clamp(local.y, TABLE.y)] as [number, number];
  };

  const handlers = (body: number, i: number) => {
    if (!onMove || !things.has(loaded.scene.bodies[body])) return {};
    // Ends a drag: hands the camera back and, unless the drag was canceled or was only a click, tells the page.
    const release = (e: ThreeEvent<PointerEvent>, commit: boolean) => {
      const d = drag.current;
      if (!d) return;
      (e.target as Element).releasePointerCapture(e.pointerId);
      if (controls) controls.enabled = true;
      drag.current = null;
      document.body.style.cursor = hover ? "grab" : "";
      const to = moved.current.get(d.body);
      if (!commit || !to || Math.hypot(to[0] - d.from[0], to[1] - d.from[1]) < 0.005) return void moved.current.delete(d.body);
      void onMove({ thing: loaded.scene.bodies[d.body], from: d.from, to }).then((ok) => ok || moved.current.delete(d.body));
    };
    return {
      onPointerOver: (e: ThreeEvent<PointerEvent>) => (e.stopPropagation(), setHover(true)),
      onPointerOut: () => setHover(false),
      onPointerDown: (e: ThreeEvent<PointerEvent>) => {
        const group = groups.current[i];
        if (!group || e.button !== 0) return;
        e.stopPropagation();
        (e.target as Element).setPointerCapture(e.pointerId);
        if (controls) controls.enabled = false; // the pointer moves the thing, not the camera
        const middle = group.getWorldPosition(new THREE.Vector3());
        const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -middle.y);
        const hit = e.ray.intersectPlane(plane, new THREE.Vector3()) ?? middle;
        drag.current = { body, i, plane, offset: middle.sub(hit), from: [group.position.x, group.position.y] };
        dropped.current = poses.current;
        document.body.style.cursor = "grabbing";
      },
      onPointerMove: (e: ThreeEvent<PointerEvent>) => {
        if (drag.current?.body !== body) return;
        const spot = onTable(e);
        if (spot) moved.current.set(body, spot);
      },
      onPointerUp: (e: ThreeEvent<PointerEvent>) => release(e, true),
      onPointerCancel: (e: ThreeEvent<PointerEvent>) => release(e, false), // the browser took the pointer, say for a scroll: put it back
    };
  };

  return (
    <>
      {byBody.map(([body, geoms], i) => (
        <group key={body} ref={(el) => void (groups.current[i] = el)} {...handlers(body, i)}>
          {geoms.map((geom, j) => (
            <Geom key={j} geom={geom} geometries={loaded.geometries} />
          ))}
        </group>
      ))}
    </>
  );
}

/**
 * Hands back one picture of the view, taken once the scene has been drawn in place.
 * It mounts only after the studio light and wood have loaded (they suspend the whole view), and nothing builds up over frames,
 * so the third frame is the finished picture.
 */
function Still({ poses, onStill }: { poses: RefObject<Float32Array | null>; onStill: (url: string) => void }) {
  const frames = useRef(0);
  // After the lens effects (priority 1) have drawn this frame, so the canvas holds the finished picture.
  useFrame(({ gl, size }) => {
    const canvas = gl.domElement;
    if (!poses.current || canvas.width < Math.floor(size.width)) return; // not placed yet, or not yet sized to its box
    if (++frames.current === 3) onStill(canvas.toDataURL("image/jpeg", 0.9));
  }, 2);
  return null;
}

export type Stage = {
  files: string; // the folder with geometry.json and meshes.bin
  camera: [number, number, number];
  distance: number; // from the camera to what it looks at
  shift: [number, number]; // where the table sits in the view, as a fraction of its width and height from the center
};

/** Says once that the view has drawn a couple of frames, so it can replace a picture of itself without a blank moment. */
function Ready({ onReady }: { onReady: () => void }) {
  const frames = useRef(0);
  useFrame(() => void (++frames.current === 3 && onReady()));
  return null;
}

/** Moves the picture inside the view without moving the camera, so the table can sit beside the page's words. */
function Frame({ shift }: { shift: [number, number] }) {
  const { camera, size } = useThree();
  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    camera.setViewOffset(size.width, size.height, -shift[0] * size.width, -shift[1] * size.height, size.width, size.height);
    return () => camera.clearViewOffset();
  }, [camera, size, shift]);
  return null;
}

/** The 3D view. It draws whatever poses the backend's simulator produced; it simulates nothing. */
/** Pass `cinematic` to choose the view from outside. Without it, the scene shows its own Cinematic button. */
/** `stage` is the public homepage's view: baked scene files, a plain backdrop, and a camera that can only look around a little. */
/** `view="table"` frames the objects on the table rather than the whole bench, for a small picture of a skill. */
/** `onMove` lets the teacher drag things on the table to correct the scene; pass it only while the scene is at rest. */
export default function BenchScene(props: {
  sceneId: number;
  poses: RefObject<Float32Array | null>;
  interactive?: boolean;
  cinematic?: boolean;
  onStill?: (url: string) => void;
  stage?: Stage;
  view?: keyof typeof VIEWS;
  onReady?: () => void; // told once the stage has drawn its first frames
  onMove?: OnMove;
}) {
  const { sceneId, poses, interactive = true, onStill, stage } = props;
  const view = VIEWS[props.view ?? "bench"];
  const [state, setState] = useState<{ id: number; loaded: Loaded } | null>(null);
  const loaded = state?.id === sceneId ? state.loaded : null;
  // While the next scene loads (say, the one a drag just saved), the last one stays on screen rather than the table going blank.
  // It is drawn still, in the poses it had when the scene changed (the same array, so a dropped thing stays where it was dropped), and never takes the next scene's poses.
  const stale = !!state && !loaded;
  const held = useMemo(() => (stale ? { current: poses.current } : poses), [stale, poses]);
  const [error, setError] = useState<string | null>(null);
  const [own, setCinematic] = useState(false);
  // The safety net: a phone starts without the costly lens effects, and any device that drops frames gives them up.
  const [lite, setLite] = useState(() => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches);
  const watch = lite ? null : <PerformanceMonitor onDecline={() => setLite(true)} />;
  const cinematic = props.cinematic ?? own;
  useEffect(() => {
    let canceled = false;
    loadScene(stage?.files ?? sceneId).then(
      (l) => !canceled && setState({ id: sceneId, loaded: l }),
      (e: Error) => !canceled && setError(e.message),
    );
    return () => void (canceled = true);
  }, [sceneId, stage?.files]);

  if (stage) {
    // No words while loading or on failure: the page's own words, sketch and still stand without the robot.
    if (!loaded) return null;
    return (
      <Canvas camera={{ position: stage.camera, fov: 30, near: 0.5, far: 40 }} dpr={lite ? [1, 1.5] : [1, 2]} shadows="percentage" onCreated={({ camera }) => camera.lookAt(...TARGET)}>
        <Lighting />
        <group rotation={[-Math.PI / 2, 0, 0]}>
          <Bodies loaded={loaded} poses={poses} />
        </group>
        <Lens focus={TARGET} lite={lite} />
        {watch}
        <Frame shift={stage.shift} />
        {props.onReady && <Ready onReady={props.onReady} />}
        {/* Turn all the way around the table, but not under it, above it, or away from it. */}
        <OrbitControls makeDefault target={TARGET} enablePan={false} enableDamping dampingFactor={0.08} rotateSpeed={0.5} zoomSpeed={0.5}
          minDistance={stage.distance * 0.75} maxDistance={stage.distance * 1.15}
          minPolarAngle={Math.PI * 0.28} maxPolarAngle={Math.PI * 0.46} />
      </Canvas>
    );
  }

  if (error) return <div className="grid h-full place-items-center p-6 text-center text-sm text-fail">{error}</div>;
  // Before the first scene arrives there is nothing to draw. When another scene is on its way, the view stays, empty, so its shaders and light are kept.
  if (!state) return <div className="h-full bg-studio" />;
  const picture = !!onStill; // a small picture: the lens's blur and glow would not show, and a smaller shadow map is enough

  return (
    <div className="relative h-full animate-fade">
      <Canvas camera={{ position: view.camera, fov: view.fov }} dpr={lite ? [1, 1.5] : [1, 2]} shadows="percentage" onCreated={({ camera }) => camera.lookAt(...view.target)}>
        <Lighting traced={cinematic} shadow={picture ? 2048 : 4096} />
        {/* The simulator is z-up; three.js is y-up. */}
        <group rotation={[-Math.PI / 2, 0, 0]}>
          <Bodies loaded={state.loaded} poses={held} onMove={interactive && !cinematic && !stale ? props.onMove : undefined} />
        </group>
        {cinematic ? <Cinematic poses={held} /> : <Lens focus={view.target} lite={lite || picture} />}
        {!cinematic && !picture && watch}
        {onStill && loaded && <Still key={sceneId} poses={poses} onStill={onStill} />}
        {interactive && <OrbitControls makeDefault target={view.target} maxPolarAngle={Math.PI / 2.05} minDistance={0.5} maxDistance={2.5} />}
      </Canvas>
      {interactive && props.cinematic === undefined && (
        <Button size="sm" className="absolute top-5.5 right-4 shadow-float" aria-pressed={cinematic} onClick={() => setCinematic(!cinematic)}>
          <Clapperboard size={16} /> {cinematic ? "Back to live view" : "Cinematic"}
        </Button>
      )}
    </div>
  );
}
