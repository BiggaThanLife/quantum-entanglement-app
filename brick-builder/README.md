# Brick Builder

A phone game for brick sets: first sort a messy pile into colour bins, then build the set step by step.

![Blender-made bricks](assets/bricks/preview.png)

## Play

It's a static web app with no build step. Serve the folder and open it on your phone:

```
cd brick-builder
python3 -m http.server 8000
# phone on the same Wi-Fi: http://<computer-ip>:8000
```

Over HTTPS (for example GitHub Pages) it can be added to the home screen and works offline.

- **Sort**: drag a piece into its colour bin, or tap the piece and then the bin. Large sets come in batches of 40.
- **Build**: pick the piece from the tray and tap its see-through ghost. Drag to orbit, pinch to zoom. **Hint** picks the next piece for you.
- **Free build**: for imported sets, and for any set once it's finished. Tap the baseplate, use **Rotate**, then **Place**.
- Progress saves on the phone. Use the **⋯** menu to skip sorting, switch modes or start over.

## Adding sets

| Source | What happens |
|---|---|
| Instruction manual PDF | Reads the parts-list pages ("3x" above each element ID) and the set number from the cover. |
| By set number | Downloads the set's parts list from Rebrickable. |
| Rebrickable CSV | On a set's Rebrickable page: Parts → Export → CSV. Works without a key. Parts outside the built-in catalogue appear as stand-in blocks. |

Turning element IDs and set numbers into shapes and colours needs a free Rebrickable API key, which you enter in the app. Imported sets have pieces but no build steps yet, so they open in free build.

Parts whose names describe their shape (`Brick 1 x 2 x 2`, `Plate 6 x 8`, `Tile 1 x 2`, `Slope 45 2 x 2`) are generated at the right size. Anything else (wheels, minifigures, Technic) is a plain stand-in block for now.

## Blender assets

`blender/generate_bricks.py` builds every part in `assets/parts.json` (bevelled bodies, studs, 45° slopes) and exports one `.glb` per part into `assets/bricks/`. The game loads those models and colours them at runtime. To add a part, add it to `parts.json` and rerun:

```
blender --background --python blender/generate_bricks.py -- --preview
# or: pip install bpy && python blender/generate_bricks.py -- --preview
```

Units: 1 Blender unit = 1 stud. A plate is 0.4 tall, a brick 1.2.

## Layout

```
index.html, style.css, sw.js     app shell, offline cache
src/main.js      home screen, import dialogs, routing
src/sort.js      sorting phase
src/build.js     guided build and free build
src/bricks.js    catalogue, colours, geometry (Blender .glb or generated)
src/sets.js      built-in sets (step lists) and saved progress
src/importer.js  PDF / CSV / Rebrickable import
vendor/          three.js 0.187, pdf.js 4
```
