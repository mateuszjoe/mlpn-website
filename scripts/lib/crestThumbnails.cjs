const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');

// Small UI variants are build artifacts only. Graphics exports still use the originals.
function thumbnail(bytes, maxSide = 192) {
  const src = PNG.sync.read(bytes);
  const factor = Math.max(src.width, src.height) / maxSide;
  if (factor <= 1) return bytes;
  const width = Math.max(1, Math.round(src.width / factor));
  const height = Math.max(1, Math.round(src.height / factor));
  const out = new PNG({ width, height });
  // Box filter with premultiplied alpha to keep transparent crest edges clean.
  for (let y = 0; y < height; y++) {
    const top = Math.round(y * src.height / height);
    const bottom = Math.round((y + 1) * src.height / height);
    for (let x = 0; x < width; x++) {
      const left = Math.round(x * src.width / width);
      const right = Math.round((x + 1) * src.width / width);
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = top; sy < bottom; sy++) {
        for (let sx = left; sx < right; sx++) {
          const i = (sy * src.width + sx) * 4;
          const alpha = src.data[i + 3];
          a += alpha;
          r += src.data[i] * alpha;
          g += src.data[i + 1] * alpha;
          b += src.data[i + 2] * alpha;
        }
      }
      const offset = (y * width + x) * 4;
      out.data[offset] = Math.round(r / (a || 1));
      out.data[offset + 1] = Math.round(g / (a || 1));
      out.data[offset + 2] = Math.round(b / (a || 1));
      out.data[offset + 3] = Math.round(a / ((bottom - top) * (right - left)));
    }
  }
  const compact = PNG.sync.write(out);
  return compact.length < bytes.length ? compact : bytes;
}

function buildCrestThumbnails(build) {
  for (const dir of ['', 'team-logos']) {
    const base = path.join(build, dir);
    const dest = path.join(build, 'thumbs', dir);
    fs.mkdirSync(dest, { recursive: true });
    for (const file of fs.readdirSync(base, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith('.png')) continue;
      const bytes = fs.readFileSync(path.join(base, file.name));
      fs.writeFileSync(path.join(dest, file.name), thumbnail(bytes));
    }
  }
}

module.exports = { buildCrestThumbnails, thumbnail };
