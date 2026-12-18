---
name: blatlas
description: Prepare one reference image or a front/back pair for Blender or Three.js with World Labs Atlas. Use for headless captioning, camera pose and depth estimation, and aligned PNG and EXR exports.
---

# blatlas

Run from the directory containing this file. Use absolute paths for inputs and a new output directory in the user's project. Atlas receives the images and uses credits. Use only the requested images and respect the user's upload and spending permissions.

1. Check that Bun is available. Run `bun install --frozen-lockfile` once per checkout. The CLI reads `WLT_API_KEY` from the environment or local `.env`. If missing, ask the user to set it locally. Never print the key.
2. Use the supplied front view first. Add a back view only for a second, opposite-facing photo with no overlapping landmarks. If the order is unclear, resolve it with the user. Never duplicate a single view.
3. Run one command for the whole set. Omit the second path for a single photo.

```sh
bun run blatlas "/path/front.jpg" "/path/back.jpg" --out "/project/references"
```

Leave the default caption prompt `4K footage, ultra-sharp, CGI` intact unless the user supplies an override. Then pass their text as one quoted `--prompt` argument. The CLI runs the shared caption and independent poses in parallel.

4. Read the JSON on stdout. Open `scene`, resolve each view's files relative to it, and inspect the `images` before returning them. Use `blenderMatrixWorld` (Z up, rows) or `threeMatrixWorld` (Y up, column-major) with the corresponding `atlasCamera.intrinsics`. The spacing between opposing views is approximate.
5. Return the PNGs and the path to `scene.json`. Stop there unless the user requested further work. On failure, preserve partial results and report the operation IDs from stderr. A fresh invocation can incur another charge.
