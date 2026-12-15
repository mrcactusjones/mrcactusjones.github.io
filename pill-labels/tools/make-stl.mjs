// Writes the base sleeve STL (../sleeve-40mm.stl) with the default dimensions and checks
// that it, and a few sample labels, are closed manifold meshes.
//   node pill-labels/tools/make-stl.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSleeve, buildLabel, checkMesh, stlBinary, DEFAULTS } from '../geometry.js';

const dir = fileURLToPath(new URL('..', import.meta.url));
let ok = true;
const report = (name, m) => {
  const c = checkMesh(m);
  const b = m.bounds();
  const size = [0, 1, 2].map(k => (b.max[k] - b.min[k]).toFixed(2)).join(' x ');
  console.log(`${c.ok ? 'ok ' : 'BAD'} ${name.padEnd(28)} ${String(c.triangles).padStart(6)} tris  ${c.volume.toFixed(0).padStart(6)} mm3  ${size}${c.badEdges ? '  bad edges: ' + c.badEdges : ''}`);
  if (!c.ok) ok = false;
};
for (const bottle of [30, 40, 50]) report(`sleeve ${bottle} mm`, buildSleeve({ bottle }));
report('sleeve 40 mm, no grip', buildSleeve({ grip: 0 }));
for (const [t, i] of [['MET', 'none'], ['LIS', 'am'], ['ATO', 'pm'], ['B12', 'both'], ['WARF', 'am'], ['8&0', 'none'], ['', 'both']]) {
  const L = buildLabel(t, i);
  report(`label ${t || '-'} ${i} body`, L.body);
  if (L.text) report(`label ${t} ${i} letters`, L.text);
  if (L.icons) report(`label ${t || '-'} ${i} icons`, L.icons);
  console.log(`    letters ${L.layout.cap.toFixed(2)} mm tall, width ${(L.layout.squeeze * 100).toFixed(0)} %`);
}
const sleeve = buildSleeve();
writeFileSync(dir + `sleeve-${DEFAULTS.bottle}mm.stl`, stlBinary(sleeve, `Pill-O-Matic 3000 sleeve for ${DEFAULTS.bottle} mm vials`));
console.log(ok ? 'all meshes closed' : 'SOME MESHES ARE NOT CLOSED');
process.exit(ok ? 0 : 1);
