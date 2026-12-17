// Regenerates sw.js: the list of files to keep offline, plus a version hash of their contents.
// Run after changing any app file:   node tools/make-sw.mjs
import { readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { createHash } from 'crypto';
import { join, relative } from 'path';
import { fileURLToPath } from 'url';

const root = fileURLToPath(new URL('..', import.meta.url));
const skip = /^(tools|\.git|node_modules)(\/|$)|(^|\/)\.|\.zip$|\.md$|^sw\.js$|^start\.(sh|bat)$|LICENSE|Copying\.txt$/;
const files = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f), rel = relative(root, p).split('\\').join('/');
    if (skip.test(rel)) continue;
    if (statSync(p).isDirectory()) walk(p); else files.push(rel);
  }
})(root);
files.sort();
const h = createHash('sha256');
for (const f of files) h.update(f).update(readFileSync(join(root, f)));
const version = h.digest('hex').slice(0, 12);
const tpl = readFileSync(join(root, 'tools/sw-template.js'), 'utf8');
writeFileSync(join(root, 'sw.js'), tpl.replace('__VERSION__', version).replace('__FILES__', JSON.stringify(['./', ...files], null, 1)));
console.log(`sw.js written: version ${version}, ${files.length} files`);
