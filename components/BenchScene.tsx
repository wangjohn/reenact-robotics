"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useSceneVersion } from "@/lib/session";
import { RACK_IDS, SLOT_PITCH, type Scene } from "@/sim/scene";

const RACK_COLOUR = { input_rack: "#A1A1AA", keep_rack: "#0E7C5A", discard_rack: "#FF7A1A" } as const;

/** The 3D view of the bench. It only reads the scene; it never moves anything. */
export default function BenchScene({ scene, interactive = true }: { scene: Scene; interactive?: boolean }) {
  useSceneVersion(scene);
  const { racks, reader, tubes, gripper, readerValue } = scene.state;

  return (
    <Canvas camera={{ position: [-0.25, 0.95, 1.35], fov: 40 }} dpr={[1, 2]}>
      <color attach="background" args={["#F4F6F3"]} />
      <ambientLight intensity={1.6} />
      <directionalLight position={[1, 2, 1.5]} intensity={1.8} />

      <mesh position={[0, -0.01, 0]}>
        <boxGeometry args={[1.5, 0.02, 0.95]} />
        <meshStandardMaterial color="#FFFFFF" />
      </mesh>

      {RACK_IDS.map((id) => (
        <mesh key={id} position={[racks[id].position.x, 0.02, racks[id].position.z]}>
          <boxGeometry args={[racks[id].slots * SLOT_PITCH + 0.02, 0.04, 0.06]} />
          <meshStandardMaterial color={RACK_COLOUR[id]} />
        </mesh>
      ))}

      <group position={[reader.position.x, 0, reader.position.z]}>
        <mesh position={[0, 0.03, 0]}>
          <boxGeometry args={[0.2, 0.06, 0.16]} />
          <meshStandardMaterial color="#2B6CB0" />
        </mesh>
        <mesh position={[0.07, 0.065, 0.05]}>
          <cylinderGeometry args={[0.014, 0.014, 0.01, 24]} />
          <meshStandardMaterial color={readerValue === null ? "#E4E4E7" : "#0E7C5A"} />
        </mesh>
      </group>

      {tubes.map((tube) => {
        const p = scene.tubePosition(tube);
        const tilted = tube.location.at === "reader" && tube.location.state === "tilted";
        return (
          <mesh key={tube.id} position={[p.x, p.y - 0.03, p.z]} rotation={[0, 0, tilted ? 0.35 : 0]}>
            <cylinderGeometry args={[0.011, 0.011, 0.1, 20]} />
            <meshStandardMaterial color={tilted ? "#B91C1C" : "#111113"} />
          </mesh>
        );
      })}

      <group position={[gripper.position.x, gripper.position.y + 0.04, gripper.position.z]}>
        {[-1, 1].map((side) => (
          <mesh key={side} position={[side * (gripper.closed ? 0.016 : 0.028), 0, 0]}>
            <boxGeometry args={[0.008, 0.07, 0.03]} />
            <meshStandardMaterial color="#52525B" />
          </mesh>
        ))}
        <mesh position={[0, 0.045, 0]}>
          <boxGeometry args={[0.08, 0.02, 0.04]} />
          <meshStandardMaterial color="#52525B" />
        </mesh>
      </group>

      {interactive && <OrbitControls makeDefault target={[0, 0.08, 0]} maxPolarAngle={Math.PI / 2.1} minDistance={0.6} maxDistance={2.2} />}
    </Canvas>
  );
}
