const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PNG } = require('pngjs');
const { thumbnail } = require('./crestThumbnails.cjs');

test('club crests fit the UI while the full FC Faworyt file stays intact', () => {
  const file = path.resolve(__dirname, '../../public/fc faworyt.png');
  const bytes = fs.readFileSync(file);
  const small = thumbnail(bytes);
  const png = PNG.sync.read(small);
  assert.equal(Math.max(png.width,png.height), 192);
  assert.ok(png.data.some((value, i) => i % 4 === 3 && value === 255));
  assert.ok(png.data.some((value, i) => i % 4 === 3 && value === 0));
  assert.ok(small.length < bytes.length / 4);
  assert.deepEqual(fs.readFileSync(file),bytes);
  assert.equal(thumbnail(small),small);
});

test('transparent pixels cannot darken the edges of a crest', () => {
  const src = new PNG({ width: 20, height: 10 });
  for (let i=0; i<src.data.length; i+=8) {
    src.data[i]=230;
    src.data[i+3]=255;
  }
  const compact = PNG.sync.read(thumbnail(PNG.sync.write(src),2));
  assert.equal(compact.width,2);
  assert.equal(compact.height,1);
  assert.deepEqual([...compact.data.slice(0,4)], [230,0,0,128]);
});
