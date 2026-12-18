import type { PinholeCamera } from "@worldlabsai/client";
import { Box3, FloatType, Matrix4, Quaternion, Vector3 } from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";

// Camera-space pixels use right, up, back. EXRLoader reads rows bottom first.
export function estimate(
  camera: PinholeCamera,
  depth: ArrayBuffer,
  back: boolean,
) {
  const { fx, fy, cx, cy, width, height } = camera.intrinsics;
  const grid = new EXRLoader().setDataType(FloatType).parse(depth);
  if (grid.width !== width || grid.height !== height || !(fx > 0 && fy > 0))
    throw new Error("Atlas depth and camera calibration disagree");

  const { quaternion, position, coordinateSystem } = camera.extrinsics;
  const rotation = new Quaternion(...quaternion).normalize();
  if (coordinateSystem === "rdf") rotation.multiply(new Quaternion(1, 0, 0, 0));
  if (back) rotation.premultiply(new Quaternion(0, 1, 0, 0));
  const world = new Matrix4().makeRotationFromQuaternion(rotation);
  world.setPosition(0, position[1], 0);

  const bounds = new Box3(),
    point = new Vector3();
  const stride = grid.data.length / (width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const z = grid.data[((height - 1 - y) * width + x) * stride];
      if (!Number.isFinite(z) || z <= 0) continue;
      point.set(((x + 0.5 - cx) * z) / fx, ((cy - y - 0.5) * z) / fy, -z);
      bounds.expandByPoint(point.applyMatrix4(world));
    }
  }
  if (bounds.isEmpty())
    throw new Error("No valid depth samples in Atlas output");
  return { world, bounds, camera };
}

// Opposing views have no shared landmarks. Keep each solve's height and tilt,
// then offset the cameras using the nearest observed surfaces, as in image-to-world.
export function place(solves: ReturnType<typeof estimate>[]) {
  const [front, back] = solves;
  const clearance = back ? Math.min(-front.bounds.max.z, back.bounds.min.z) : 0;
  const offset = clearance >= 0 ? 0.4 * clearance : clearance - 0.05;
  return solves.map(({ world, bounds, camera }, i) => {
    const shift = new Vector3(0, 0, i === 0 ? offset : -offset);
    bounds.translate(shift);
    world.premultiply(new Matrix4().makeTranslation(shift));
    // Blender is Z-up. Both cameras look along their local -Z.
    const blender = new Matrix4().makeRotationX(Math.PI / 2).multiply(world);
    const rows = blender.transpose().toArray();
    const { height, fy } = camera.intrinsics;
    return {
      atlasCamera: camera,
      verticalFovDegrees: (2 * Math.atan(height / (2 * fy)) * 180) / Math.PI,
      threeMatrixWorld: world.toArray(),
      blenderMatrixWorld: [0, 4, 8, 12].map((start) =>
        rows.slice(start, start + 4),
      ),
      bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
    };
  });
}
