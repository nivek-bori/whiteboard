import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { WebpackPlugin } from '@electron-forge/plugin-webpack';

const ts = {
  test: /\.tsx?$/,
  exclude: /node_modules/,
  use: { loader: 'ts-loader', options: { transpileOnly: true, compilerOptions: { noEmit: false } } },
};
const resolve = { extensions: ['.tsx', '.ts', '.js', '.json'] };
export default {
  packagerConfig: {
    asar: true,
    extraResource: [
      './src/renderer/assets/OFL.txt', './src/renderer/assets/Plex-OFL.txt',
      './node_modules/koffi/LICENSE.txt',
      ...(process.platform === 'darwin' ? [`./node_modules/@koromix/koffi-darwin-${process.arch}/darwin_${process.arch}`] : []),
    ],
    appBundleId: 'local.whiteboard.desktop',
    extendInfo: {
      CFBundleDocumentTypes: [{
        CFBundleTypeName: 'Whiteboard document', CFBundleTypeRole: 'Editor',
        LSHandlerRank: 'Owner', LSItemContentTypes: ['local.whiteboard.document'],
        CFBundleTypeExtensions: ['whiteboard'],
      }],
      UTExportedTypeDeclarations: [{
        UTTypeIdentifier: 'local.whiteboard.document', UTTypeDescription: 'Whiteboard document',
        UTTypeConformsTo: ['public.json'],
        UTTypeTagSpecification: { 'public.filename-extension': ['whiteboard'] },
      }],
    },
  },
  // The locally built arm64 bundle needs a valid signature after its binary,
  // document types and renderer assets have been packaged.
  hooks: {
    postPackage: async (_config, result) => {
      if (result.platform !== 'darwin') return;
      for (const output of result.outputPaths) {
        const bundle = path.join(output, 'Whiteboard.app');
        execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', bundle]);
        execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
      }
    },
  },
  rebuildConfig: {},
  makers: [],
  plugins: [new WebpackPlugin({
    devServer: { host: "localhost", hot: false, liveReload: false, client: false, webSocketServer: false },
    mainConfig: { entry: './src/main/index.ts', module: { rules: [ts, { resourceQuery: /raw/, type: 'asset/source' }] }, resolve, devtool: 'source-map' },
    devContentSecurityPolicy: "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self' ws://localhost:*; img-src 'self' data: whiteboard-image:",
    renderer: {
      config: {
        devtool: 'source-map', resolve,
        module: { rules: [ts, { test: /\.css$/, use: ['style-loader', 'css-loader'] }, { test: /\.(ttf|woff2)$/, type: 'asset/inline' }] },
      },
      entryPoints: [{
        html: './src/index.html', js: './src/renderer/index.tsx', name: 'main_window',
        preload: { js: './src/preload.ts' },
      }],
    },
  })],
};
