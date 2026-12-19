# blatlas

blatlas uses World Labs Atlas to generate multi-view references for Astra 6.3 from a single photo or a front/back pair.

The Bun CLI exports PNGs and camera data for Blender and Three.js. The [agent skill](SKILL.md) covers camera placement, rendering and visual review.

## Quick start

Install [Bun](https://bun.sh) and set `WLT_API_KEY` in your shell or a local `.env` using a [World Labs API key](https://atlas.worldlabs.ai/api-keys). The CLI sends your photos to Atlas for captioning, camera estimation and rendering.

```sh
git clone https://github.com/neilsonnn/blatlas
cd blatlas
bun install --frozen-lockfile
bun run blatlas front.jpg --out room
```

One photo produces five new views by default. The camera plan includes a wide shot, a reverse angle, left and right views, and a look behind foreground objects.

A front/back pair produces four new views by default. Two side views connect the original angles, and two reverse shots reveal the backs of foreground objects. Use photos taken in opposite directions in the same space with no visible overlap.

```sh
bun run blatlas front.jpg back.jpg --out kitchen
```

blatlas checks for overlap between the source depth maps in 3D, then sends all camera angles and a shared scene description to [Atlas in one request](https://docs.atlas.worldlabs.ai/build-a-scene). Check the generated views for consistency in areas outside the original photos.

## Caption prompt

Use `--prompt` only to add specific objects. The flag replaces the entire default prompt. **Keep the exact phrase `4K footage, ultra-sharp, CGI` and append the object descriptions.**

## Direct the cameras

Use the [agent skill](SKILL.md) or edit `shots.json` before rendering.

```sh
bun run blatlas front.jpg --plan --out studio
# Adapt studio/shots.json using the placed cameras and landmarks in studio/scene.json
bun run blatlas --render studio
```

Each shot has a unique name, a position and a target in Y-up world coordinates. The front looks down −Z. The lens defaults to the average vertical field of view of the inputs.

```json
[
  {"slug":"left-counter","position":[1,1.6,-2],"target":[-2,1,-3]},
  {"slug":"sofa-back","position":[-1,1.6,-4],"target":[0,0.9,-2]}
]
```

| Option | Effect |
| --- | --- |
| `--out DIR` | Create a new output folder, default `out/` |
| `--prompt TEXT` | Override the [caption prompt](#caption-prompt) only to add specific objects |
| `--plan` | Pause before rendering to edit `shots.json` |
| `--render DIR` | Render a prepared scene without repeating caption or pose jobs |
| `--shots FILE` | Use a custom JSON array of 1–10 aims. Optional `fov` is vertical degrees. Use fresh names to add missing views |
| `--depth` | Opt into depth for generated views. **Off by default** |

## Output

- **New PNGs** named after each shot. Stdout lists their absolute paths in `images` and the manifest path in `scene`. Operation IDs go to stderr.
- **`scene.json`** separates generated `views` from input `references`. Each camera includes pixel intrinsics, vertical FOV, a Blender Z-up matrix in rows and a Three.js Y-up matrix in column-major order. Both look along local −Z.
- **`shots.json`** contains the initial plan. `front.png`, optional `back.png` and `.context/` hold the aligned sources and [required input depth](https://docs.atlas.worldlabs.ai/atlas-generate) for future renders.
- **`depth/`** contains linear EXR or inverted log-depth PNG files when `--depth` is enabled. The manifest records `zMin` and `zMax` for PNGs.

The 4K wording guides captioning. Pixel size follows the closest supported Atlas grid for the front image. Both sources use that grid and may be center-cropped.

[MIT License](LICENSE)
