# blatlas

**Give it one photo or two opposing photos. Get the rest of the scene as new images.**

blatlas uses World Labs Atlas to render a set of related camera angles for Blender, Three.js or visual reference. It runs headlessly with Bun and TypeScript. No editor or server.

## Give this to your agent

> Clone https://github.com/neilsonnn/blatlas and follow SKILL.md. Use my attached photo(s) to render the missing views of one cohesive scene. Choose cameras for the actual space, check the resulting images together, and show me the new views. Keep depth off.

## Run it yourself

Install [Bun](https://bun.sh) and set `WLT_API_KEY` in your shell or a local `.env` using a [World Labs API key](https://atlas.worldlabs.ai/api-keys). Each run sends images to Atlas and uses credits for a shared caption, one pose estimate per photo and the requested new views.

```sh
git clone https://github.com/neilsonnn/blatlas
cd blatlas
bun install --frozen-lockfile
bun run blatlas front.jpg --out room
```

With one photo, the default plan renders a wider shot, a reverse angle, both flanks and a view looking back at the foreground. With an opposing pair, it bridges the two missing sides and looks back at each foreground. Use two photos facing opposite directions in the same space with no overlapping visible surfaces.

```sh
bun run blatlas front.jpg back.jpg --out kitchen --prompt "Soft morning light"
```

The CLI places the inputs, checks that opposing depth bounds are separate, and sends all target cameras to [Atlas together](https://docs.atlas.worldlabs.ai/build-a-scene) with one shared scene description. Unseen areas are inferred. Check consistency before relying on them.

## Direct the cameras

For a scene-specific plan, use the [agent skill](SKILL.md) or edit the shots yourself.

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
| `--prompt TEXT` | Replace the default caption prompt **4K footage, ultra-sharp, CGI** |
| `--plan` | Pause before rendering to edit `shots.json` |
| `--render DIR` | Render a prepared scene without repeating caption or pose jobs |
| `--shots FILE` | Use a custom JSON array of 1–10 aims. Optional `fov` is vertical degrees. Use fresh names to add missing views |
| `--depth` | Opt into depth for generated views. **Off by default** |

## Output

- **New PNGs** named after each shot. Stdout lists their absolute paths in `images` and the manifest path in `scene`. Operation IDs go to stderr.
- **`scene.json`** separates generated `views` from input `references`. Each camera includes pixel intrinsics, vertical FOV, a Blender Z-up matrix in rows and a Three.js Y-up matrix in column-major order. Both look along local −Z.
- **`shots.json`** contains the initial plan. `front.png`, optional `back.png` and `.context/` hold the aligned sources and [required input depth](https://docs.atlas.worldlabs.ai/atlas-generate) for future renders.
- **`depth/`** appears only with `--depth`. It holds linear EXR or inverted log-depth PNG with `zMin` and `zMax` in the manifest.

The 4K wording guides captioning. Pixel size follows the closest supported Atlas grid for the front image. Both sources use that grid and may be center-cropped.

[Apache-2.0](LICENSE). Camera placement and coverage planning adapted from [image-to-world](https://github.com/neilsonnn/image-to-world).
