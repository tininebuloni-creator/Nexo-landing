const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, 'public');
const IGN = ['node_modules', '.git', 'dist'];
const re = /[\w\-\.\/%]*logo(?:2|-sm[\w\-]*)\.(?:png|webp)/gi;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (IGN.includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.(html|css|js)$/i.test(p)) continue;
    const t = fs.readFileSync(p, 'utf8');
    for (const m of t.matchAll(re)) {
      const ref = m[0].replace(/^\.\//, '');
      const dest = ref.startsWith('/') ? path.join(ROOT, ref) : path.join(path.dirname(p), ref);
      if (!fs.existsSync(dest)) console.log('FALTA:', path.relative(ROOT, p), '->', m[0]);
    }
  }
})(ROOT);
console.log('revision terminada');
