import { build, defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { copyFile, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveBuildRevision } from './buildRevision.ts';

const rootPackage = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as { version: string };
const sourceDateEpoch = Number(process.env.SOURCE_DATE_EPOCH);
const buildDate = new Date(
  Number.isFinite(sourceDateEpoch) && sourceDateEpoch > 0 ? sourceDateEpoch * 1000 : Date.now(),
)
  .toISOString()
  .slice(0, 10);
const buildRevision = resolveBuildRevision(process.env.OGRAF_BUILD_REVISION, () =>
  execFileSync('git', ['rev-parse', '--short=8', '--verify', 'HEAD'], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: 2_000,
    windowsHide: true,
  }),
);

const STATIC_ASSET_MIME: Record<string, string> = {
  '.gltf': 'model/gltf+json',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ktx2': 'image/ktx2',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};

function serveStaticDirectory(
  urlPrefix: string,
  rootDir: string,
): (
  req: { url?: string; method?: string },
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(body?: string): void;
  } & NodeJS.WritableStream,
  next: () => void,
) => void {
  const resolvedRoot = resolve(rootDir);
  return (req, res, next) => {
    const rawUrl = req.url ?? '';
    if (!rawUrl.startsWith(urlPrefix)) {
      next();
      return;
    }
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const pathWithoutQuery = rawUrl.slice(urlPrefix.length).split(/[?#]/)[0] ?? '';
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathWithoutQuery);
    } catch {
      res.statusCode = 400;
      res.end('Bad Request');
      return;
    }
    const candidate = resolve(resolvedRoot, decoded.replace(/^\/+/, ''));
    if (candidate !== resolvedRoot && !candidate.startsWith(resolvedRoot + sep)) {
      res.statusCode = 403;
      res.end('Forbidden');
      return;
    }
    if (!existsSync(candidate)) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    let stats;
    try {
      stats = statSync(candidate);
    } catch {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    if (!stats.isFile()) {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
    const mime = STATIC_ASSET_MIME[extname(candidate).toLowerCase()] ?? 'application/octet-stream';
    res.statusCode = 200;
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', String(stats.size));
    res.setHeader('Cache-Control', 'no-cache');
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    createReadStream(candidate).pipe(res);
  };
}

/**
 * Serves workspace-root `assets/` (e.g. `assets/gltf/...`) during dev and exposes Three.js
 * Draco & Basis/KTX2 WASM decoders at `/three-decoders/{draco,basis}/` in both dev and build.
 */
function serveWorkspaceAssetsAndDecoders(): Plugin {
  const workspaceAssetsRoot = fileURLToPath(new URL('../../assets', import.meta.url));
  const dracoDir = fileURLToPath(
    new URL('../../node_modules/three/examples/jsm/libs/draco/gltf', import.meta.url),
  );
  const basisDir = fileURLToPath(
    new URL('../../node_modules/three/examples/jsm/libs/basis', import.meta.url),
  );
  let outDir = fileURLToPath(new URL('./dist', import.meta.url));

  return {
    name: 'serve-workspace-assets-and-three-decoders',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(serveStaticDirectory('/assets/', workspaceAssetsRoot));
      server.middlewares.use(serveStaticDirectory('/three-decoders/draco/', dracoDir));
      server.middlewares.use(serveStaticDirectory('/three-decoders/basis/', basisDir));
    },
    async writeBundle() {
      const dracoOut = join(outDir, 'three-decoders', 'draco');
      const basisOut = join(outDir, 'three-decoders', 'basis');
      await mkdir(dracoOut, { recursive: true });
      await mkdir(basisOut, { recursive: true });
      for (const file of ['draco_wasm_wrapper.js', 'draco_decoder.wasm', 'draco_decoder.js']) {
        const src = join(dracoDir, file);
        if (existsSync(src)) await copyFile(src, join(dracoOut, file));
      }
      for (const file of ['basis_transcoder.js', 'basis_transcoder.wasm']) {
        const src = join(basisDir, file);
        if (existsSync(src)) await copyFile(src, join(basisOut, file));
      }
    },
  };
}

function keepRuntimeBundleFresh(options: {
  name: string;
  runtimeRootUrl: string;
  watchDirs: string[];
  outputFileName: string;
}): Plugin {
  const runtimeRoot = fileURLToPath(new URL(options.runtimeRootUrl, import.meta.url));
  const watched = options.watchDirs.map((dir) =>
    normalizePath(fileURLToPath(new URL(dir, import.meta.url))),
  );
  let rebuilding = false;
  let pending = false;
  let reportError = (message: string) => console.error(message);
  const rebuild = async () => {
    if (rebuilding) {
      pending = true;
      return;
    }
    rebuilding = true;
    try {
      // The editor imports this bundle as raw source. Publishing only the completed chunk keeps
      // HMR from resolving a missing/partial file while the library build replaces its output.
      const result = await build({
        root: runtimeRoot,
        logLevel: 'warn',
        build: { write: false, emptyOutDir: false },
      });
      const bundles = Array.isArray(result) ? result : [result];
      let source: string | undefined;
      for (const bundle of bundles)
        if ('output' in bundle)
          for (const output of bundle.output)
            if (output.type === 'chunk' && output.fileName === options.outputFileName)
              source = output.code;
      if (source === undefined)
        throw new Error(`The ${options.outputFileName} build did not produce its entry module.`);
      const directory = join(runtimeRoot, 'dist');
      const temporary = join(directory, `.${options.outputFileName}-${process.pid}.tmp`);
      await mkdir(directory, { recursive: true });
      try {
        await writeFile(temporary, source);
        await rename(temporary, join(directory, options.outputFileName));
      } finally {
        await rm(temporary, { force: true });
      }
    } catch (error) {
      // An incomplete edit must not terminate the editor's long-running dev server.
      reportError(
        `Export runtime rebuild (${options.outputFileName}) failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      rebuilding = false;
      if (pending) {
        pending = false;
        void rebuild();
      }
    }
  };

  return {
    name: options.name,
    configureServer(server) {
      reportError = (message) => server.config.logger.error(message);
      server.watcher.add(watched);
      server.watcher.on('change', (file) => {
        const path = normalizePath(file);
        if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(path)) return;
        if (watched.some((dir) => path.startsWith(`${dir}/`))) void rebuild();
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        transitionLogicNews: fileURLToPath(
          new URL('./transition-logic-news.html', import.meta.url),
        ),
      },
    },
  },
  define: {
    __OGRAF_STUDIO_VERSION__: JSON.stringify(rootPackage.version),
    __OGRAF_STUDIO_BUILD_DATE__: JSON.stringify(buildDate),
    __OGRAF_STUDIO_BUILD_REVISION__: JSON.stringify(buildRevision),
  },
  // Export embeds the runtime distributions as raw source. Rebuild them whenever their source
  // changes so a long-running editor dev session cannot preview newer code than it packages.
  plugins: [
    react(),
    serveWorkspaceAssetsAndDecoders(),
    keepRuntimeBundleFresh({
      name: 'keep-export-runtime-fresh',
      runtimeRootUrl: '../../packages/ograf-runtime',
      watchDirs: ['../../packages/ograf-runtime/src', '../../packages/scene-model/src'],
      outputFileName: 'graphic-runtime.js',
    }),
    keepRuntimeBundleFresh({
      name: 'keep-three-runtime-fresh',
      runtimeRootUrl: '../../packages/three-runtime',
      watchDirs: ['../../packages/three-runtime/src', '../../packages/scene-model/src'],
      outputFileName: 'three-runtime.js',
    }),
  ],
});
