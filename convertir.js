const fs = require('fs'), path = require('path');
const sharp = require('sharp');

const ROOT = path.join(__dirname, 'public');
const EXCLUIR = /(^|[\/])logo\.png$/i;
const IGNORAR = ['node_modules', '.git', 'dist'];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORAR.includes(e.name)) continue;
    const p = path.join(dir, e.name);
    e.isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}

(async () => {
  const files = walk(ROOT).filter(f => !/[\\/]vendor[\\/](?!brand[\\/])/i.test(f));

  for (const f of files.filter(f => /\.(png|jpe?g)$/i.test(f) && !EXCLUIR.test(f))) {
    await sharp(f).webp({ quality: 82 }).toFile(f.replace(/\.(png|jpe?g)$/i, '.webp'));
    fs.unlinkSync(f);
    console.log('convertido:', path.relative(ROOT, f));
  }

  for (const f of files.filter(f => /\.(html|css|js)$/i.test(f))) {
    const txt = fs.readFileSync(f, 'utf8');
    const nuevo = txt.replace(/[\w\-\.\/%]+\.(?:png|jpe?g)(?=["'\)\?\s])/gi,
      m => EXCLUIR.test(m) ? m : m.replace(/\.(png|jpe?g)$/i, '.webp'));
    if (nuevo !== txt) {
      fs.writeFileSync(f, nuevo);
      console.log('actualizado:', path.relative(ROOT, f));
    }
  }
})();
