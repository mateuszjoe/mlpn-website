const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const variant = process.argv[2];
if (!['production','test'].includes(variant)) throw new Error('Wybierz production lub test.');
const production = variant === 'production';
const dir = production ? 'dist-production' : 'dist';
const env = { ...process.env, MLPN_APP_VARIANT: variant, EXPO_NO_TELEMETRY: '1' };
if (production) env.EXPO_PUBLIC_PILOT_TYPER_URL = '';
const result = spawnSync(process.execPath, [
  require.resolve('expo/bin/cli'), 'export', '--platform', 'all', '--output-dir', dir, '--max-workers', '2'
], { env, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status || 1);
const metadata = JSON.parse(fs.readFileSync(path.join(dir, 'metadata.json'), 'utf8'));
for (const platform of ['android','ios']) {
  const bundle = fs.readFileSync(path.join(dir, metadata.fileMetadata[platform].bundle));
  if (production && ['/typer/picks/', '127.0.0.1:4199'].some(value => bundle.includes(value))) {
    throw new Error('Wykryto testowego Typera w wydaniu ' + platform);
  }
  console.log(variant, platform, bundle.length, 'B');
}
