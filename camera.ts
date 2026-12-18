import type { PinholeCamera } from "@worldlabsai/client";
import { Box3, FloatType, Matrix4, Quaternion, Vector3 } from "three";
import { EXRLoader } from "three/examples/jsm/loaders/EXRLoader.js";

type XYZ = [number, number, number];
export type Shot = { slug: string; position: XYZ; target: XYZ; fov?: number };

function matrix({ extrinsics: e }: PinholeCamera) {
  const q = new Quaternion(...e.quaternion).normalize();
  if (e.coordinateSystem === "rdf") q.multiply(new Quaternion(1, 0, 0, 0));
  return new Matrix4().makeRotationFromQuaternion(q).setPosition(...e.position);
}

function pinhole(
  world: Matrix4,
  intrinsics: PinholeCamera["intrinsics"],
): PinholeCamera {
  return {
    intrinsics,
    extrinsics: {
      position: new Vector3().setFromMatrixPosition(world).toArray(),
      quaternion: new Quaternion()
        .setFromRotationMatrix(world)
        .normalize()
        .toArray(),
      coordinateSystem: "rub",
    },
  };
}

export function calibration(camera: PinholeCamera) {
  const world = matrix(camera);
  const { height, fy } = camera.intrinsics;
  // Blender is Z-up. Both cameras look along their local -Z.
  const blender = new Matrix4().makeRotationX(Math.PI / 2).multiply(world);
  const rows = blender.transpose().toArray();
  return {
    atlasCamera: camera,
    verticalFovDegrees: (2 * Math.atan(height / (2 * fy)) * 180) / Math.PI,
    threeMatrixWorld: world.toArray(),
    blenderMatrixWorld: [0, 4, 8, 12].map((start) =>
      rows.slice(start, start + 4),
    ),
  };
}

// Match image-to-world's independent, ground-aligned front/back captures.
export function estimate(
  camera: PinholeCamera,
  depth: ArrayBuffer,
  back: boolean,
) {
  const { fx, fy, cx, cy, width, height } = camera.intrinsics;
  const grid = new EXRLoader().setDataType(FloatType).parse(depth);
  if (grid.width !== width || grid.height !== height || !(fx > 0 && fy > 0))
    throw new Error("Atlas depth and camera calibration disagree");
  const world = matrix(camera).setPosition(0, camera.extrinsics.position[1], 0);
  if (back) world.premultiply(new Matrix4().makeRotationY(Math.PI));

  const bounds = new Box3(),
    point = new Vector3();
  const stride = grid.data.length / (width * height);
  // EXRLoader stores the bottom scanline first.
  function unproject(x: number, y: number) {
    const z = grid.data[((height - 1 - y) * width + x) * stride];
    if (Number.isFinite(z) && z > 0)
      return point.set(
        ((x + 0.5 - cx) * z) / fx,
        ((cy - y - 0.5) * z) / fy,
        -z,
      );
  }
  const depths: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = unproject(x, y);
      if (!p) continue;
      bounds.expandByPoint(p);
      if (x % 8 === 0 && y % 8 === 0) depths.push(-p.z);
    }
  }
  if (!depths.length) throw new Error("No valid depth samples in Atlas output");
  depths.sort((a, b) => a - b);
  const medianDepth = depths[Math.floor(depths.length / 2)];
  // Sparse world-space picks give the agent real targets for furniture and walls.
  const picks = Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: 5 }, (_, col) =>
      unproject(
        Math.floor(((col + 0.5) * width) / 5),
        Math.floor(((row + 0.5) * height) / 5),
      )?.clone(),
    ),
  );
  return {
    world,
    bounds: bounds.applyMatrix4(world),
    camera,
    medianDepth,
    picks,
  };
}

export function place(solves: ReturnType<typeof estimate>[]) {
  const [front, back] = solves;
  const clearance = back ? Math.min(-front.bounds.max.z, back.bounds.min.z) : 0;
  const offset = 0.4 * Math.max(0, clearance);
  return solves.map(({ world, bounds, camera, medianDepth, picks }, i) => {
    const shift = new Vector3(0, 0, i === 0 ? offset : -offset);
    bounds.translate(shift);
    world.premultiply(new Matrix4().makeTranslation(shift));
    return {
      ...calibration(pinhole(world, camera.intrinsics)),
      bounds: { min: bounds.min.toArray(), max: bounds.max.toArray() },
      medianDepth,
      picks: picks.map((row) =>
        row.map((p) =>
          p
            ? p
                .applyMatrix4(world)
                .toArray()
                .map((v) => +v.toFixed(3))
            : null,
        ),
      ),
    };
  });
}

type Anchor = ReturnType<typeof place>[number];

export function checkPlacement(anchors: Anchor[]) {
  const [front, back] = anchors;
  if (!front || anchors.length > 2)
    throw new Error("Expected one or two references");
  if (
    back &&
    ![0, 2].some(
      (k) =>
        front.bounds.max[k] < back.bounds.min[k] ||
        back.bounds.max[k] < front.bounds.min[k],
    )
  )
    throw new Error(
      "Front and back depth bounds touch or overlap. Check the opposing inputs before generating.",
    );
}

export function suggest([front, back]: Anchor[]): Shot[] {
  const [, y, z] = front.atlasCamera.extrinsics.position;
  const d = front.medianDepth;
  const shots: Shot[] = [];
  function add(slug: string, position: XYZ, target: XYZ) {
    shots.push({ slug, position, target });
  }
  if (!back) {
    add("wide-front", [0, y, z + 0.35 * d], [0, y, z - 0.6 * d]);
    add("reverse-room", [-0.08 * d, y, z - 0.72 * d], [0, y, z]);
    for (const s of [-1, 1]) {
      add(
        s < 0 ? "left-flank" : "right-flank",
        [-s * 0.16 * d, y, z - 0.36 * d],
        [s * 0.36 * d, y, z - 0.46 * d],
      );
    }
  } else {
    const span = Math.min(d, back.medianDepth);
    const h = (y + back.atlasCamera.extrinsics.position[1]) / 2;
    for (const s of [-1, 1]) {
      add(
        s < 0 ? "bridge-left" : "bridge-right",
        [-s * 0.14 * span, h, s * 0.12 * span],
        [s * 0.45 * span, h, 0],
      );
    }
  }
  // Look back across a foreground edge from beyond it, with a lateral offset.
  for (const a of back ? [front, back] : [front]) {
    const sign = a === front ? -1 : 1;
    const [, h, origin] = a.atlasCamera.extrinsics.position;
    const scale = a.medianDepth;
    const p = a.picks[3][2] ?? a.picks[4][2];
    const distance = Math.min(
      0.6 * scale,
      Math.max(0.18 * scale, p ? sign * (p[2] - origin) : 0.35 * scale),
    );
    add(
      a === front ? "front-return" : "back-return",
      [-sign * 0.21 * scale, h, origin + sign * (distance + 0.22 * scale)],
      [0, Math.max(h * 0.55, p?.[1] ?? h * 0.7), origin + sign * distance],
    );
  }
  return shots.map((s) => ({
    ...s,
    position: rounded(s.position),
    target: rounded(s.target),
  }));
}

function rounded(p: XYZ): XYZ {
  return [+p[0].toFixed(3), +p[1].toFixed(3), +p[2].toFixed(3)];
}

export function plan(input: unknown): Shot[] {
  if (!Array.isArray(input)) throw new Error("Expected a JSON array of shots");
  const shots = input.flat();
  if (!shots.length || shots.length > 10)
    throw new Error("Plan 1 to 10 new views");
  const seen = new Set(["front", "back"]);
  const vec = (p: unknown) =>
    Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
  return shots.map((shot) => {
    const { slug, position, target, fov } = shot ?? {};
    if (
      typeof slug !== "string" ||
      !/^[a-z][a-z0-9-]{0,63}$/.test(slug) ||
      seen.has(slug)
    )
      throw new Error("Use unique lowercase shot names such as left-flank");
    seen.add(slug);
    if (
      !vec(position) ||
      !vec(target) ||
      Math.hypot(target[0] - position[0], target[2] - position[2]) < 1e-6
    )
      throw new Error(
        slug + " needs distinct XYZ position and target with a nonvertical aim",
      );
    if (fov !== undefined && !(Number.isFinite(fov) && fov >= 10 && fov <= 120))
      throw new Error("Vertical fov must be 10 to 120 degrees");
    return { slug, position, target, fov };
  });
}

export function aim(anchors: Anchor[], shots: Shot[]) {
  const { width, height } = anchors[0].atlasCamera.intrinsics;
  const lens =
    anchors.reduce((sum, a) => sum + a.verticalFovDegrees, 0) / anchors.length;
  const cameras = shots.map(({ position, target, fov = lens }) => {
    const eye = new Vector3(...position);
    const world = new Matrix4()
      .lookAt(eye, new Vector3(...target), new Vector3(0, 1, 0))
      .setPosition(eye);
    const f = height / (2 * Math.tan((fov * Math.PI) / 360));
    return pinhole(world, {
      width,
      height,
      fx: f,
      fy: f,
      cx: width / 2,
      cy: height / 2,
    });
  });
  if (
    new Set(
      cameras.map((c) =>
        JSON.stringify(c, (_, v) =>
          typeof v === "number" ? +v.toFixed(6) : v,
        ),
      ),
    ).size !== cameras.length
  )
    throw new Error("Remove duplicate camera views");
  return cameras;
}
