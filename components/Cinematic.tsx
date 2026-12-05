"use client";

// The cinematic view: the same scene, path traced. Light bounces for real, so shadows, reflections
// and colour bleed are physically right. It takes seconds to settle, so it is for stills.
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Matrix4 } from "three";
import { WebGLPathTracer } from "three-gpu-pathtracer";

const SETTLE_FRAMES = 10; // how long the bodies must hold still before tracing starts

/** Draws the scene by path tracing. While bodies move it draws the usual way, and starts over when they stop. */
export default function Cinematic({ poses }: { poses: RefObject<Float32Array | null> }) {
  const gl = useThree((state) => state.gl);
  const tracer = useMemo(() => {
    const made = Object.assign(new WebGLPathTracer(gl), { bounces: 6, renderScale: 1 / gl.getPixelRatio() });
    made.textureSize.set(2048, 1024); // textures are resampled to this; the room photo is twice as wide as tall
    return made;
  }, [gl]);
  useEffect(() => () => tracer.dispose(), [tracer]);

  const last = useRef<Float32Array | null>(null);
  const still = useRef(0);
  const view = useRef(new Matrix4());
  useFrame(({ scene, camera }) => {
    still.current = poses.current === last.current ? still.current + 1 : 0;
    last.current = poses.current;
    if (still.current < SETTLE_FRAMES) return gl.render(scene, camera);
    if (still.current === SETTLE_FRAMES) tracer.setScene(scene, camera);
    else if (!view.current.equals(camera.matrixWorld)) tracer.updateCamera();
    view.current.copy(camera.matrixWorld);
    tracer.renderSample();
  }, 1);
  return null;
}
