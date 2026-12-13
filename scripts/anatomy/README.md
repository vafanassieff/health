# Building the body map's model

`runner.glb` and `structures.json`, the 3D model of `/body` and `/renfo` and its catalog, are built
here from Z-Anatomy and installed by hand in `DATA_DIR/anatomy/` (outside git). The model's own
README and VERIFY.txt, beside the two files, carry its credits (CC BY-SA 4.0), its counts and its
checksums.

## Inputs

| What          | From                                                                                        | sha256                             |
| ------------- | ------------------------------------------------------------------------------------------- | ---------------------------------- |
| Z-Anatomy.zip | `https://raw.githubusercontent.com/Z-Anatomy/Models-of-human-anatomy/master/Z-Anatomy.zip`  | `e0296885…9da736`                  |
| Startup.blend | `Z-Anatomy/Startup.blend` in that zip (2023-05-02, 307 MB)                                  | `9f08a17e…a35afcd`                 |
| TA2.csv       | `https://raw.githubusercontent.com/Z-Anatomy/Models-of-human-anatomy/master/TA2.csv`        | `0f9092a3…835974`                  |
| Blender       | `https://download.blender.org/release/Blender4.2/blender-4.2.23-linux-x64.tar.xz`, unpacked | `blender-4.2.23.sha256`, beside it |

The whole checksums are in the model's VERIFY.txt.

## Build

Docker, about 4 GB of memory and 4 minutes:

```sh
scripts/anatomy/build.sh Startup.blend TA2.csv blender-4.2.23-linux-x64 out/
```

It writes `out/runner.glb`, `out/structures.json` and `out/verify.json` (the model read back as the
page reads it: counts, bounds, every node against the catalog), and stops when they disagree.
Two runs give the same catalog byte for byte and the same meshes (triangle and vertex counts,
bounds), but not the same `runner.glb` bytes: its size moves by a few hundred bytes, so its checksum
in VERIFY.txt is the installed file's, not a build's to match.

- `defs.py`: the selection. Each entry is a Z-Anatomy object, the structure's id, its kind, its
  region and its names. An id is never renamed: journal notes and pins refer to it.
- `build.py`: runs inside Blender. It starts from an empty file and appends only the objects the
  table names. Opening `Startup.blend` as the scene evaluates all of Z-Anatomy and takes over 9 GB.
- `verify.mjs`: the check, run beside glTF Transform's `node_modules`.
- `ids.mjs`: the model's muscle and tendon ids as `src/strength/structures.ts`.

## After a build

1. When the build says ids are not in `structures.ts` yet, regenerate it and format it:
   `node scripts/anatomy/ids.mjs out/structures.json > src/strength/structures.ts`.
2. Run the strength tests against the new catalog: `ANATOMY_STRUCTURES=out/structures.json pnpm test`.
3. When the bounds moved, update `MODEL_BOUNDS` (`src/anatomy/catalog.ts`): a pin outside them is
   refused.
4. Copy `runner.glb` and `structures.json` to `DATA_DIR/anatomy/`, with the model's README and
   VERIFY.txt brought up to date. Deploy the app with them, or before: an app with narrower bounds
   refuses the pins of a larger model.
