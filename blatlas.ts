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
import { estimate, place } from "./camera";

const defaultPrompt = "4K footage, ultra-sharp, CGI";
const usage = `bun run blatlas FRONT [BACK] [--out DIR] [--prompt TEXT]

Supply one photo or two opposing photos in front/back order.
--out, -o     New output directory (default: out)
--prompt, -p  Atlas caption prompt (default: ${defaultPrompt})

Requires WLT_API_KEY. Sends images to World Labs Atlas and uses credits.`;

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

async function main() {
  const { values, positionals: files } = parseArgs({
    args: Bun.argv.slice(2),
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      out: { type: "string", short: "o" },
      prompt: { type: "string", short: "p" },
    },
  });
  if (values.help) return console.log(usage);
  if (files.length < 1 || files.length > 2) throw new Error(usage);
  const prompt = values.prompt?.trim() || defaultPrompt;
  const out = resolve(values.out ?? "out");
  const apiKey = process.env.WLT_API_KEY?.trim();
  if (!apiKey) throw new Error("Set WLT_API_KEY in your environment or .env");
  const client = createClient({ apiKey });
  const inputs = await Promise.all(files.map(prepare));
  if (
    inputs.length === 2 &&
    inputs[0].frame.imageAsset.base64 === inputs[1].frame.imageAsset.base64
  )
    throw new Error("Front and back must be different views");
  await mkdir(dirname(out), { recursive: true });
  await mkdir(out);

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
  const poses = inputs.map(async ({ frame, targetResolution }, i) => {
    const side = i === 0 ? "front" : "back";
    const response = await finish(
      client,
      client.tasks.images2PosedRGBD(
        {
          frames: [frame],
          targetResolution,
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
    const [rgb, exr, confidence] = await Promise.all([
      download(client, imageAsset),
      download(client, depth.depthAsset),
      depth.confidenceAsset && download(client, depth.confidenceAsset),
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
    const paths = {
      image: side + ".png",
      depth: side + ".exr",
      confidence: confidence ? side + "-confidence.png" : undefined,
    };
    await Bun.write(join(out, paths.image), await canvas.encode("png"));
    await Bun.write(join(out, paths.depth), exr);
    if (confidence && paths.confidence)
      await Bun.write(join(out, paths.confidence), confidence);
    return { side, paths, solve };
  });
  const [text, posed] = await Promise.all([caption, Promise.all(poses)]);
  if (
    !text.enhancedPrompt?.trim() ||
    text.frames.length !== files.length ||
    text.frames.some((f) => !f.caption?.trim())
  )
    throw new Error("Incomplete Atlas caption");
  const cameras = place(posed.map((p) => p.solve));
  const views = posed.map(({ side, paths }, i) => ({
    side,
    ...paths,
    caption: text.frames[i].caption,
    ...cameras[i],
  }));
  const scene = join(out, "scene.json");
  await Bun.write(
    scene,
    JSON.stringify(
      { prompt, enhancedPrompt: text.enhancedPrompt, views },
      null,
      2,
    ) + "\n",
  );
  console.log(
    JSON.stringify({ scene, images: views.map((v) => join(out, v.image)) }),
  );
}

main().catch((error) => {
  console.error("blatlas:", error.message);
  process.exitCode = 1;
});
