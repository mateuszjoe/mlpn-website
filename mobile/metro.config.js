const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [...config.watchFolders, path.resolve(__dirname, '../src/lib')];
// Exclude the pilot implementation and its HTTP client from the release graph.
if (process.env.MLPN_APP_VARIANT === 'production' || process.env.MLPN_NATIVE_BUILD === '1') {
  const resolve = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) => {
    if (name === './src/TyperPanel') return { type: 'empty' };
    return (resolve || context.resolveRequest)(context, name, platform);
  };
}
module.exports = config;
