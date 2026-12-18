# blatlas

Turn one photo or two opposing photos into camera-matched reference images for Blender and Three.js. Runs from a terminal with Bun, TypeScript and World Labs Atlas. No editor or local server.

## Give this to an agent

> Clone https://github.com/neilsonnn/blatlas and follow SKILL.md. Use my attached images in front/back order. Return the reference PNGs and the path to scene.json.

## Run it yourself

Install [Bun](https://bun.sh) and set `WLT_API_KEY` in your shell or a local `.env` using a [World Labs API key](https://atlas.worldlabs.ai/api-keys). Each run sends the photos to Atlas and uses credits for one shared caption and one pose estimate per image.

```sh
git clone https://github.com/neilsonnn/blatlas
cd blatlas
bun install --frozen-lockfile
bun run blatlas front.jpg
```

For two views and a custom caption prompt, run

```sh
bun run blatlas front.jpg back.jpg --out kitchen --prompt "Soft morning light"
```

- The first image is the front. The optional second image should face the opposite way with no shared landmarks. One input produces one view.
- `--prompt` (`-p`) replaces the default **4K footage, ultra-sharp, CGI**. This text guides captioning. Image size follows the [Atlas depth grid](https://docs.atlas.worldlabs.ai/images-to-posed-images), which may crop the edges.
- `--out` (`-o`) selects a new folder. The default is `out/`. Existing folders are never overwritten.
- `--help` (`-h`) prints usage. Successful runs print JSON with absolute `scene` and `images` paths on stdout. Operation IDs go to stderr.

## What you get

| File | Contents |
| --- | --- |
| `front.png`, optional `back.png` | Reference images aligned to the camera and depth grid |
| `front.exr`, optional `back.exr` | Linear camera-space depth in world units |
| `*-confidence.png` | Per-pixel confidence when Atlas supplies it |
| `scene.json` | User prompt, enhanced prompt and ordered views with captions, relative paths, camera calibration, vertical FOV, transforms and depth bounds |

Atlas estimates each pose independently while captioning runs. For a pair, blatlas turns the back camera 180° and uses the nearest depth on each side to estimate spacing. Treat the distance between cameras as approximate.

Use `views[i].atlasCamera.intrinsics` for the image dimensions and pixel calibration. The raw Atlas pose is local to each solve. Use the placed camera-to-world matrices for the pair.

- **Blender** uses Z up. Assign `camera.matrix_world = mathutils.Matrix(view["blenderMatrixWorld"])`. For horizontal sensor fit, set the lens in mm to `sensor_width * fx / width`.
- **Three.js** uses Y up. Load `view.threeMatrixWorld` with `new THREE.Matrix4().fromArray(...)`. Use `verticalFovDegrees` and `width / height` for a centered perspective camera. Bounds are in this coordinate system.

Both cameras look along local −Z. Preserve `cx` and `cy` for off-center projections.

[Apache-2.0](LICENSE). Based on the reference workflow in [image-to-world](https://github.com/neilsonnn/image-to-world).
