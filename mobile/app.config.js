const { readConfig } = require('./src/memberProtocol.cjs');

module.exports = ({ config }) => {
  const variant = process.env.MLPN_APP_VARIANT || 'test';
  if (!['production', 'test'].includes(variant)) throw new Error('Nieznany wariant MLPN.');
  const production = variant === 'production';
  const nativeBuild = process.env.MLPN_NATIVE_BUILD === '1';
  if ((production || nativeBuild) && !readConfig(process.env.EXPO_PUBLIC_SUPABASE_URL, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY)) {
    throw new Error('Wydanie MLPN wymaga publicznej konfiguracji Supabase.');
  }
  if ((production || nativeBuild) && process.env.EXPO_PUBLIC_PILOT_TYPER_URL) {
    throw new Error('Usuń adres lokalnego Typera z konfiguracji wydania mobilnego.');
  }
  const scheme = production ? 'mlpn' : 'mlpn-test';
  const id = production ? 'pl.mlpn.mobile' : 'pl.mlpn.mobile.test';
  return {
    ...config,
    name: production ? 'MLPN' : 'MLPN Test',
    // Both variants belong to one EAS project and have separate device identities.
    slug: config.slug,
    scheme,
    platforms: production || nativeBuild ? ['android', 'ios'] : ['android', 'ios', 'web'],
    ios: { ...config.ios, bundleIdentifier: id },
    android: { ...config.android, package: id },
    extra: {
      ...config.extra,
      oauthCallback: scheme + '://auth/callback',
      enablePilot: !production && Boolean(process.env.EXPO_PUBLIC_PILOT_TYPER_URL),
    },
  };
};
