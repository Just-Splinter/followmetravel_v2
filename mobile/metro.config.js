// Standalone Expo project (the repository is not a workspace): Metro's defaults, plus one rule.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// The contract fixtures (src/api/mock*.ts, fixtures*.ts) ship only in builds that use them
// (EXPO_PUBLIC_API_URL=mock): elsewhere `require('./mock')` in src/api/client.ts resolves to a
// stub, so recette and production bundles carry no demo data.
if (process.env.EXPO_PUBLIC_API_URL !== 'mock') {
  const stub = path.join(__dirname, 'src/api/mock.stub.ts');
  const resolve = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (moduleName === './mock' && context.originModulePath.replace(/\\/g, '/').endsWith('/src/api/client.ts')) return { type: 'sourceFile', filePath: stub };
    return (resolve ?? context.resolveRequest)(context, moduleName, platform);
  };
}

module.exports = config;
