const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, 'public');
const IGN = ['node_modules', '.git', 'dist'];
const re = /\.logo-icon--pampa-inline\s*\{[^}]*\}\s*/g;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (IGN.includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.css$/i.test(p)) continue;
    const t = fs.readFileSync(p, 'utf8');
    const n = t.replace(re, '');
    if (n !== t) { fs.writeFileSync(p, n); console.log('limpiado:', path.relative(ROOT, p)); }
  }
})(ROOT);
