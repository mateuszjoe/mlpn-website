const fs = require('node:fs');
const { PNG } = require('pngjs');
// Resolve .env.production.local, .env.local, .env.production and .env just like the build.
process.env.NODE_ENV = 'production';
const env = require('react-scripts/config/env')('').raw;
const value = key => env[key];
function isPublicKey(key) {
  if (key?.startsWith('sb_publishable_')) return true;
  try {
    const parts = key.split('.');
    return parts.length === 3 && JSON.parse(Buffer.from(parts[1], 'base64url')).role === 'anon';
  } catch { return false; }
}
if (value('REACT_APP_SIMULATION_DATE') || value('REACT_APP_REVIEW_PREVIEW') === 'true' || value('REACT_APP_PILOT_TYPER_URL')) {
  throw Error('Przed zbudowaniem serwisu wyłącz symulację, podgląd i pilotaż Typera.');
}
if (!/^https:\/\/[a-z0-9.-]+\/?$/i.test(value('REACT_APP_SUPABASE_URL')) ||
    !isPublicKey(value('REACT_APP_SUPABASE_ANON_KEY')) ||
    value('REACT_APP_SUPABASE_URL') !== value('REACT_APP_MEMBER_SUPABASE_URL') ||
    !value('REACT_APP_MEMBER_SUPABASE_PUBLISHABLE_KEY')?.startsWith('sb_publishable_')) {
  throw Error('Sprawdź publiczną konfigurację serwisu i kont kibiców.');
}
// Package the existing app icon at the exact sizes declared in the manifest.
const source = PNG.sync.read(fs.readFileSync('mobile/assets/mlpn-on-dark.png'));
fs.mkdirSync('public/icons', { recursive: true });
for (const size of [180, 192, 512]) {
  const icon = new PNG({width: size, height: size});
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const src = 4 * (Math.floor((y + 0.5) * source.height / size) * source.width + Math.floor((x + 0.5) * source.width / size));
    source.data.copy(icon.data, (size * y + x) * 4, src, src + 4);
  }
  fs.writeFileSync('public/icons/mlpn-' + size + '.png', PNG.sync.write(icon));
}
