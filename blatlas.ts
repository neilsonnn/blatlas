#!/usr/bin/env bun
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  createClient,
  type Operation,
  type TaskAsset,
  type WorldLabsClient,
} from "@worldlabsai/client";
import {
  aim,
  calibration,
  checkPlacement,
  estimate,
  place,
  plan,
  suggest,
  type Shot,
} from "./camera";

const defaultPrompt = "4K footage, ultra-sharp, CGI";
const usage = `Generate the missing views of one scene from one or two opposing photos.

bun run blatlas FRONT [BACK] [--out DIR] [--prompt TEXT] [--shots FILE]
bun run blatlas FRONT [BACK] --plan --out DIR
bun run blatlas --render DIR [--shots FILE]

--out, -o     New scene directory (default: out)
--prompt, -p  Override only to add specific objects. We strongly recommend
              keeping "${defaultPrompt}" and appending the objects.
--plan        Pause after placing sources and writing editable shots.json
--render      Render from a prepared directory without repeating input jobs
--shots       JSON array of {slug, position, target, fov?} in world coordinates
--depth       Request generated depth in addition to RGB (off by default)

Requires WLT_API_KEY. Sends images to World Labs Atlas.`;

async function prepare(path: string) {
  const image = await loadImage(await readFile(path));
  const { width, height } = image;
  const scale = Math.min(1, 1080 / Math.max(width, height));
  const canvas = createCanvas(
    Math.max(1, Math.round(width * scale)),
    Math.max(1, Math.round(height * scale)),
  );
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const jpeg = await canvas.encode("jpeg", 86);
  const grids: [number, number][] = [
    [960, 720],
    [1280, 720],
    [528, 704],
    [720, 1280],
  ];
  const distance = ([w, h]: number[]) =>
    Math.abs(Math.log(width / height) - Math.log(w / h));
  const targetResolution = grids.sort((a, b) => distance(a) - distance(b))[0];
  const frame = {
    imageAsset: { base64: "data:image/jpeg;base64," + jpeg.toString("base64") },
  };
  return { frame, targetResolution };
}

async function finish<T>(client: WorldLabsClient, task: Promise<Operation<T>>) {
  const op = await task;
  console.error("Atlas operation", op.id);
  const done = await client.operations.wait(op);
  if (done.error || !done.response)
    throw new Error(
      done.error?.message || "Atlas returned no result for " + op.id,
    );
  return done.response;
}

async function download(client: WorldLabsClient, asset: TaskAsset) {
  if (asset.base64)
    return Buffer.from(asset.base64.replace(/^data:[^,]+,/, ""), "base64");
  const url =
    asset.url ||
    (asset.assetId &&
      (await client.assets.createReadUrl(asset.assetId)).readUrl);
  if (!url || new URL(url).protocol !== "https:")
    throw new Error("Missing Atlas download URL");
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(
      "Atlas asset download failed (HTTP " + response.status + ")",
    );
  return Buffer.from(await response.arrayBuffer());
}

const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";

async function initialize(
  client: WorldLabsClient,
  files: string[],
  out: string,
  prompt: string,
) {
  const inputs = await Promise.all(files.map(prepare));
  if (
    inputs.length === 2 &&
    inputs[0].frame.imageAsset.base64 === inputs[1].frame.imageAsset.base64
  )
    throw new Error("Front and back must be different views");
  await mkdir(dirname(out), { recursive: true });
  await mkdir(out);
  await mkdir(join(out, ".context"));

  // Use the same pixels for the shared caption and each independent pose.
  const caption = finish(
    client,
    client.tasks.atlasComposePrompt(
      {
        prompt,
        frames: inputs.map((input) => input.frame),
      },
      { wait: true },
    ),
  );
  const poses = inputs.map(async ({ frame }, i) => {
    const side = i === 0 ? "front" : "back";
    const response = await finish(
      client,
      client.tasks.images2PosedRGBD(
        {
          frames: [frame],
          targetResolution: inputs[0].targetResolution,
          canonicalizeToFirstFrame: false,
          base64Outputs: true,
        },
        { wait: true },
      ),
    );
    const result = response.frames[0];
    if (!result?.depth?.depthAsset)
      throw new Error("Missing " + side + " depth");
    const { imageAsset, camera, depth } = result;
    const [rgb, exr] = await Promise.all([
      download(client, imageAsset),
      download(client, depth.depthAsset),
    ]);
    const solve = estimate(camera, new Uint8Array(exr).buffer, i === 1);
    const image = await loadImage(rgb);
    const { width, height } = camera.intrinsics;
    const canvas = createCanvas(width, height);
    const scale = Math.max(width / image.width, height / image.height);
    const w = image.width * scale,
      h = image.height * scale;
    canvas
      .getContext("2d")
      .drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    const imagePath = side + ".png";
    await Bun.write(join(out, imagePath), await canvas.encode("png"));
    await Bun.write(join(out, ".context", side + ".exr"), exr);
    return { side, image: imagePath, solve };
  });
  const [text, posed] = await Promise.all([caption, Promise.all(poses)]);
  if (
    !text.enhancedPrompt?.trim() ||
    text.frames.length !== files.length ||
    text.frames.some((f) => !f.caption?.trim())
  )
    throw new Error("Incomplete Atlas caption");
  const cameras = place(posed.map((p) => p.solve));
  const references = posed.map(({ side, image }, i) => ({
    side,
    image,
    caption: text.frames[i].caption,
    ...cameras[i],
  }));
  checkPlacement(references);
  return {
    prompt,
    enhancedPrompt: text.enhancedPrompt,
    references,
    views: [] as View[],
  };
}

type Scene = Awaited<ReturnType<typeof initialize>>;
type View = ReturnType<typeof calibration> &
  Shot & { image: string; depth?: string; zMin?: number; zMax?: number };

async function render(
  client: WorldLabsClient,
  out: string,
  scene: Scene,
  shots: Shot[],
  returnDepth: boolean,
) {
  const { references, enhancedPrompt } = scene;
  checkPlacement(references);
  const targetCameras = aim(references, shots);
  const { width, height } = references[0].atlasCamera.intrinsics;
  if (!enhancedPrompt?.trim()) throw new Error("Missing shared scene caption");
  if (
    references.some(
      ({ atlasCamera: c }) =>
        c.intrinsics.width !== width || c.intrinsics.height !== height,
    )
  )
    throw new Error("All input cameras must share a grid");
  if (
    returnDepth &&
    new Set(
      [...references.map((r) => r.atlasCamera), ...targetCameras].map((c) =>
        c.extrinsics.position.join(","),
      ),
    ).size === 1
  )
    throw new Error("Depth requires at least one translated camera");
  for (const { slug } of shots) {
    if (
      scene.views.some((v) => v.slug === slug) ||
      (await Bun.file(join(out, slug + ".png")).exists())
    )
      throw new Error(
        slug + " already exists. Submit only missing shots with new names.",
      );
  }

  // Depth belongs to the input geometry even for RGB-only generation.
  const inline = async (path: string, type: string) => ({
    base64:
      "data:image/" +
      type +
      ";base64," +
      (await readFile(join(out, path))).toString("base64"),
  });
  const contextFrames = await Promise.all(
    references.map(async (ref, i) => {
      const side = i === 0 ? "front" : "back";
      return {
        camera: ref.atlasCamera,
        imageAsset: await inline(side + ".png", "png"),
        depth: {
          depthAsset: await inline(".context/" + side + ".exr", "x-exr"),
        },
      };
    }),
  );

  // One batch lets Atlas decide what fills unseen space jointly across cameras.
  const response = await finish(
    client,
    client.tasks.atlasGenerate(
      {
        contextFrames,
        targetCameras,
        prompt: enhancedPrompt,
        enhancePrompt: false,
        returnDepth,
        modelParameters: { seed: 42 },
      },
      { wait: true },
    ),
  );
  const frames = response.frames;
  if (!frames || frames.length !== shots.length)
    throw new Error("Atlas did not return the requested number of views");

  const views = await Promise.all(
    frames.map(async (frame, i) => {
      const shot = shots[i];
      const view: View = {
        ...shot,
        image: shot.slug + ".png",
        ...calibration(frame.camera),
      };
      const rgb = await loadImage(await download(client, frame.imageAsset));
      if (rgb.width !== width || rgb.height !== height)
        throw new Error(shot.slug + " does not match the requested image grid");
      const canvas = createCanvas(width, height);
      canvas.getContext("2d").drawImage(rgb, 0, 0);
      await Bun.write(join(out, view.image), await canvas.encode("png"));
      if (returnDepth) {
        const depth = frame.depth;
        if (!depth) throw new Error("Atlas returned no depth for " + shot.slug);
        const log = "logDepthAsset" in depth;
        view.depth = "depth/" + shot.slug + (log ? ".png" : ".exr");
        if (log) {
          view.zMin = depth.zMin;
          view.zMax = depth.zMax;
        }
        await Bun.write(
          join(out, view.depth),
          await download(client, log ? depth.logDepthAsset : depth.depthAsset),
        );
      }
      return view;
    }),
  );
  scene.views.push(...views);
  return views.map((v) => join(out, v.image));
}

async function main() {
  const { values, positionals: files } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      out: { type: "string", short: "o" },
      prompt: { type: "string", short: "p" },
      plan: { type: "boolean" },
      render: { type: "string" },
      shots: { type: "string" },
      depth: { type: "boolean" },
    },
  });
  if (values.help) return console.log(usage);
  const resume = values.render !== undefined;
  if (
    resume
      ? files.length ||
        values.out ||
        values.plan ||
        values.prompt !== undefined ||
        !values.render
      : files.length < 1 || files.length > 2
  )
    throw new Error(usage);
  if (values.plan && values.depth)
    throw new Error("Pass --depth with --render");
  const out = resolve(values.render ?? values.out ?? "out");
  const manifest = join(out, "scene.json");
  const shotFile = join(out, "shots.json");
  const requested = values.shots
    ? plan(await Bun.file(values.shots).json())
    : undefined;
  const apiKey = process.env.WLT_API_KEY?.trim();
  if (!apiKey) throw new Error("Set WLT_API_KEY in your environment or .env");
  const client = createClient({ apiKey });
  const scene: Scene = resume
    ? await Bun.file(manifest).json()
    : await initialize(
        client,
        files,
        out,
        values.prompt?.trim() || defaultPrompt,
      );
  const shots =
    requested ??
    plan(resume ? await Bun.file(shotFile).json() : suggest(scene.references));
  if (!resume) {
    await Bun.write(manifest, json(scene));
    await Bun.write(shotFile, json(shots));
  }
  if (values.plan)
    return console.log(
      JSON.stringify({
        scene: manifest,
        shots: shotFile,
        next: "--render",
        directory: out,
      }),
    );
  const images = await render(client, out, scene, shots, values.depth ?? false);
  await Bun.write(manifest, json(scene));
  console.log(JSON.stringify({ scene: manifest, images }));
}

main().catch((error) => {
  console.error("blatlas:", error.message);
  process.exitCode = 1;
});
