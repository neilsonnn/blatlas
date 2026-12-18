---
name: blatlas
description: Generate the missing views of a complete, cohesive scene from one photo or an opposing front/back pair. Use World Labs Atlas to render new angles for Blender, Three.js or visual reference through the headless Bun CLI.
---

# Generate the rest of the scene

**Deliver a set of newly rendered PNGs that read as different cameras in the same place.** Input placement, captioning and posing are preparation. Continue through rendering and visual review. Returning the input photos, camera estimates or a shot plan alone leaves the task unfinished.

Run from this checkout with `bun install --frozen-lockfile` and `WLT_API_KEY` set locally. Atlas receives the photos and uses credits. Use only the user's inputs and authorized budget. Keep the key private. Use absolute paths and a fresh output directory.

## 1. Establish the scene before rendering

Inspect the photo(s). Identify the main subject, recognizable edges, lighting, scale, open space and which sides are missing. Name one hidden foreground surface for each input, such as the back of a sofa or the far face of a counter. For two photos, confirm they face opposite ways in the same space and have no common visible surfaces. Clarify ambiguous inputs. Never duplicate an image to create a pair.

```sh
bun run blatlas "/path/front.jpg" "/path/back.jpg" --out "/project/room" --plan
```

Omit the back path for one photo. Preserve the default caption prompt `4K footage, ultra-sharp, CGI` unless the user provides an override. Pass their text once with `--prompt`. Plan the missing angles while the shared caption and separate pose jobs run.

The CLI follows [image-to-world's placement rules](https://github.com/neilsonnn/image-to-world/blob/main/skills/image-to-world/references/cli.md#automatic-frontback-separation).

- The world is +Y up. The front faces −Z. A single input sits at X=Z=0 with its solved height and tilt.
- For a pair, rotate the back 180° about Y to face +Z. Keep each solve's height and rotation. Place the front at +Z and the back at −Z, each offset by **40% of the shorter forward clearance** from the unshifted depth bounds.
- The two source depth clouds must never touch or overlap. The CLI checks for a strictly positive gap on X or Z before rendering. If blocked, check the inputs and report the conflict. Do not drop a source or bypass the check. Both sources stay active. New views should overlap the anchors to connect them.

## 2. Choose the cameras

Read `scene.json` and adapt `shots.json` to the actual scene. The suggested positions are starting points. Each reference includes the placed camera, bounds and a 5×5 grid of world-space `picks` at 10%, 30%, 50%, 70% and 90% of image width and height, ordered top to bottom and left to right. A null pick lacks reliable depth. Use these landmarks to choose targets and find open camera positions.

Follow the [image-to-world camera sequence](https://github.com/neilsonnn/image-to-world/blob/main/skills/image-to-world/SKILL.md#auto-generate-camera-placement).

1. **One source.** Pull well behind the source camera in free space. Aim forward for a wider view of the foreground and sides. Move across the room and turn back toward the source. Add offset left and right flanks together. Keep recognizable edges in neighboring views.
2. **Two sources.** Start with left and right bridge views across the missing sides. Frame landmarks from the opposing inputs where possible. Skip directions already covered by a source.
3. **Hidden surfaces.** Move past each foreground landmark in open space, step sideways and aim back toward the source at the hidden face. Keep a shared edge in frame. Looking down the aisle beside a sofa will not show its back. One shot can satisfy multiple goals.
4. **Remaining gaps.** Add only substantial missing areas. Avoid cameras inside furniture or beyond walls. Give each shot a distinct position and descriptive slug. Stop early when covered. Cap the first pass at 10 generated views.

Write an array of world-space aims. Adapt the numbers to the solved space. Leave out `fov` to keep the average input vertical field of view across the plan. Override it in degrees only for a requested lens.

```json
[
  {"slug":"wide-kitchen","position":[0,1.6,1.5],"target":[0,1.5,-3]},
  {"slug":"island-return","position":[1,1.6,-4],"target":[0,1,-2]}
]
```

## 3. Render the entire plan and review it

```sh
bun run blatlas --render "/project/room"
```

**Always run this step after planning.** Submit all selected views together. Atlas sees the same posed sources and enhanced scene description in one request. RGB is the default. Never add `--depth` unless the user requests depth for generated views. Source depth is required internally.

Read stdout JSON. Open every generated PNG in `images` alongside the inputs. Check that walls connect, furniture stays put, landmarks retain their scale, light is consistent and each named hidden surface is actually visible. Exclude contradictory views from the recommended set. If a specific gap remains within budget, submit only new aims with unique names via `--render "/project/room" --shots "/project/gaps.json"`. This reuses the source poses and caption. Never blindly repeat a paid job. Preserve partial files and operation IDs on failure.

Show the new views and link the output folder and `scene.json`. Identify any missed surfaces or inconsistent guesses. The user can use the PNGs directly or match their cameras using `blenderMatrixWorld`, `threeMatrixWorld` and `atlasCamera.intrinsics`. Deliver images and camera data without building a mesh or launching an editor.
