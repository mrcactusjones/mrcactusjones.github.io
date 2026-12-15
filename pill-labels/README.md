# Pill-O-Matic 3000

Big, swappable, two-colour 3D printed labels for pharmacy pill bottles. A **sleeve** slides
over the vial; a **label** with raised 3-letter text slides down into a dovetail rail on the
sleeve and rests on a stop. Swap a label by pulling up on its top edge.

Unlisted page: `/pill-labels/` (not linked from the Toolkit, `noindex`).

## Files

- `index.html`: the page, styled as a 1990 Macintosh application (menu bar, pinstriped windows, Chicago type): AMS colours, med list, 3D preview, downloads (Bambu Studio `.3mf`, STL zip, custom sleeve STL).
- `fonts/ChicagoFLF.*`: ChicagoFLF, a freely distributed recreation of the classic Mac Chicago typeface, for the interface.
- `geometry.js`: sleeve, label and print-plan geometry. No DOM, so it also runs in Node.
- `glyphs.js`: flattened outlines of A–Z, 0–9 and a few symbols from Atkinson Hyperlegible Bold (`OFL.txt`), made by `tools/make-glyphs.mjs`.
- `sleeve-40mm.stl`: the base sleeve (default dimensions), made by `tools/make-stl.mjs`, which also checks every mesh is closed.
- Shared: `../lib/print3d.js` (3MF/zip/STL writers, printer presets), `../lib/earcut.js` (cap triangulation), `../lib/three/` (preview).

## How it fits together

- All labels are the same size (38 × 19.5 mm, 2.4 mm base + 0.6 mm letters), so every label fits every sleeve whatever the bottle size.
- Label cross-section is a dovetail: 38 mm wide at the back, 35.6 mm at the face. The slot has 0.2 mm side clearance.
- A 1.5 mm grip ridge on the slot floor takes up the play and presses 0.15 mm, so labels stay put upside down. The label's bottom back edge is chamfered so it rides over the ridge.
- Labels print face up; letters/icons are separate parts on the top 3 layers. Plates are grouped by base colour so the AMS only swaps for the letters.
- Sleeves print upright with no supports; the bore has a 0.6 mm lead-in chamfer at both ends.

Regenerate the base STL after changing `DEFAULTS`: `node pill-labels/tools/make-stl.mjs`.
