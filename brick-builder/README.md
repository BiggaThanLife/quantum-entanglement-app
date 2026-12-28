# Brick Builder

A phone game for brick sets: first sort a messy pile into coloured trays, then build the set step by step.

![Blender-made bricks](assets/bricks/preview.png)

## Play

It's a static web app with no build step. Serve the folder and open it on your phone:

```
cd brick-builder
python3 -m http.server 8000
# phone on the same Wi-Fi: http://<computer-ip>:8000
```

Over HTTPS (for example GitHub Pages) it can be added to the home screen and works offline.

- **Sort**: full screen. Pick a piece up (it floats over the heap) and drop or toss it into the tray of its colour, or tap the piece and then the tray. The wrong tray throws it back. Hold a piece to see its colour. Large sets come in batches in up to 6 colours; choose how many pieces at once (Small 40, Big 100 or Huge 200) in the ⋯ menu while sorting. Big piles pour in waves of 40.
- **Build**: pick the piece from the tray and tap its see-through ghost. Drag to orbit, pinch to zoom. **Hint** picks the next piece for you.
- **Free build**: for imported sets, and for any set once it's finished. Tap the baseplate, use **Rotate**, then **Place**.
- **The manual's steps** (imported sets with a manual): a bar over the tray shows the step number and the pieces its parts box asks for, read from the manual and matched against its parts list (a **?** marks a guess). Tap a piece to take it from the tray; placing it ticks it off, and a finished step moves to the next. **📖** opens the manual at the step's page, and an open manual follows along. The first visit reads the manual's text once (about 10 seconds); each page's pieces are read as you reach them. Hide or show the bar from the ⋯ menu.
- **Jumper plates**: a piece put on a jumper (a plate with its stud in the middle, such as a 1 x 2 or a 2 x 2 with a centre stud) centres on that stud, half a stud off the grid, as on the real thing. Sub-assemblies moved together do the same.
- **Baseplate size**: in free build, choose 16 to 64 studs square in the ⋯ menu. A new build starts big enough for the set's longest pieces with room around them. Pieces on the workbench move with the plate's edge, and the plate won't shrink past pieces on it.
- **Find a piece**: tap 🔍 Find in the tray and type the number printed under the piece in the manual's parts list (like 4211613), a part number, or words such as "brown corner". Or tap that number (or its picture) in the manual viewer.
- **Fix a piece**: tap a placed piece (or press and hold it while a tray piece is selected). It lifts and shows its name, colour and manual number, with **Move** (or just drag it), **Find more** and **To tray**.
- **Sub-assemblies**: in free build, tap **🛠 Workbench** to swing over to the tan strip beside the baseplate and build a small part there. Tap any piece of it and choose **Move N together** to carry everything joined to it as one: drag it, ⟳ to turn, ▲ ▼ for the level, then **Place**. **Undo** puts it back where it was.
- **Shape check**: with a manual loaded, tap **🧩 Check shapes** in the tray. Each piece's model is drawn from many angles and its outline compared with the piece's picture in the manual's parts list; pieces that look different get a ⚠ in the tray and are listed worst first.
- **Fix a shape**: tap **🧩 Shape** on a placed piece's card (or a piece in the shape check list). It shows the manual picture beside the game's model with a match score, suggests shapes that match better, and lets you change the shape, size, studs or mirror it. For pieces the quick controls can't make, **Build from blocks** builds the piece from blocks (box, frame with a hole, round, slope, cut corner), each with its own position, size, top studs, side studs on any face and hollow studs; presets (window frame, bracket, hanging bracket, side studs, panel, slope, round) give a start. **Save shape** applies it to every copy of that piece (kept on the phone); **Looks fine** stops the warning; **Back to original** undoes a fix.
- **Which piece, which colour?** In the manual, tap a piece in a step's parts box. It is cut out of the page and compared with every picture in the parts list at the back (size, outline and colour, all as this manual prints them), so the sheet names the exact piece and colour; tap a row to take it from the tray. Tap inside a built-up model for a colour check alone. This is what tells black from dark grey on the page.
- Progress saves on the phone. Use the **⋯** menu to skip sorting, switch modes or start over.

## Adding sets

| Source | What happens |
|---|---|
| Instruction manual PDF | Reads the parts-list pages ("3x" above each element ID) and matches them **offline** against Rebrickable's element table in `assets/rb/`. No key or internet needed. |
| By set number | Downloads the set's parts list from Rebrickable. Needs a free API key and a page that can reach rebrickable.com (not the claude.ai-hosted copy). |
| Rebrickable CSV | On a set's Rebrickable page: Parts → Export → CSV. Works without a key. Parts outside the built-in catalogue appear as stand-in blocks. |

Imported sets have pieces but no build steps yet, so they open in free build. To refresh the offline tables, download `elements`, `parts`, `colors` and `sets` (.csv.gz) from rebrickable.com/downloads and run `python3 tools/build_rebrickable_data.py <folder>`.

Parts whose names describe their shape (`Brick 1 x 2 x 2`, `Plate 6 x 8`, `Tile 1 x 2`, `Slope 45 2 x 2`) are generated at the right size. Anything else (wheels, minifigures, Technic) is a plain stand-in block for now.

## Tests

Browser tests play the game on a phone-sized screen (390 × 844, touch) and check the results:

```
npm i -g playwright        # once, if it isn't installed
node tests/run.mjs         # everything
node tests/run.mjs zoom    # just the tests whose names start with "zoom"
```

The runner serves the app itself. Most tests use the X-Files (21369) manual: put it at `tests/fixtures/21369.pdf` (it isn't committed) or point `MANUAL_PDF` at it; without it those tests are skipped. Screenshots of each test's last screen go to `tests/shots/`.

## Blender assets

`blender/generate_bricks.py` builds every part in `assets/parts.json` (bevelled bodies, studs, 45° slopes) and exports one `.glb` per part into `assets/bricks/`. The game loads those models and colours them at runtime. To add a part, add it to `parts.json` and rerun:

```
blender --background --python blender/generate_bricks.py -- --preview
# or: pip install bpy && python blender/generate_bricks.py -- --preview
```

Units: 1 Blender unit = 1 stud. A plate is 0.4 tall, a brick 1.2.

## Exact piece shapes (LDraw)

Most pieces use exact models from the [LDraw parts library](https://library.ldraw.org), the community library of LEGO part models, licensed CC BY 2.0 (credit: the LDraw contributors). `tools/build_ldraw.mjs` turns about 2,200 common parts into compact meshes packed into one file, `assets/ldraw/models.bin`, with `index.json` mapping Rebrickable numbers to LDraw parts and each part to its place in the pack. When a set opens, the game fetches only its pieces' bytes with range requests (if a server doesn't support those, it loads the pack once). A piece's footprint (which studs it covers, such as the notch in a corner tile) comes from its model, so what you see is what fits. A fix saved in Check shapes still wins over the LDraw model. Pieces LDraw doesn't have (mostly minifigure assemblies) fall back to the Blender or generated models.

To rebuild after updating the library (download `complete.zip` from library.ldraw.org and unzip it):

```
node tools/build_ldraw.mjs path/to/ldraw [--sets inventory.json] [--top 2500]
```

`--sets` adds every part of one or more set inventories (`[{"p": "3001"}, …]`); `--top` is how many of the most common parts to include.

## Layout

```
index.html, style.css, sw.js     app shell, offline cache
src/main.js      home screen, import dialogs, routing
src/sort.js      sorting phase
src/build.js     guided build and free build
src/bricks.js    catalogue, colours, geometry (LDraw, Blender .glb or generated)
src/sets.js      built-in sets (step lists) and saved progress
src/importer.js  PDF / CSV / Rebrickable import
src/manual.js    manual viewer, parts-list pictures
src/steps.js     steps and their pieces, read from a manual
src/pieceid.js   matching a piece cut out of a page to the parts list
assets/ldraw/    exact part meshes from LDraw (tools/build_ldraw.mjs)
vendor/          three.js 0.187, pdf.js 4
```
