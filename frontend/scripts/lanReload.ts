import { randomUUID } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';

const revisionPath = '/__workspace_dev_revision';

function isInside(directory: string, file: string) {
  const path = relative(directory, file);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

export function lanReload(): Plugin {
  const serverId = randomUUID();
  let revision = 0;
  const currentRevision = () => serverId + ':' + revision;

  return {
    name: 'workspace-lan-reload',
    apply: 'serve',
    configureServer(server) {
      // Vite's browser client can still try a WebSocket upgrade with HMR disabled.
      // The API proxy leaves unmatched upgrades open, so close Vite's sockets here.
      server.httpServer?.on('upgrade', (request, socket) => {
        const protocols = request.headers['sec-websocket-protocol'];
        if (
          typeof protocols !== 'string' ||
          !protocols.split(',').some((value) => ['vite-hmr', 'vite-ping'].includes(value.trim()))
        )
          return;
        socket.on('error', () => socket.destroy());
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      });

      const { root, publicDir } = server.config;
      const directories = [resolve(root, 'src'), resolve(root, '../shared')];
      if (publicDir) directories.push(publicDir);
      server.watcher.add(directories);
      server.watcher.on('all', (event, file) => {
        if (!['add', 'change', 'unlink'].includes(event)) return;
        if (file === resolve(root, 'index.html') || directories.some((dir) => isInside(dir, file)))
          revision++;
      });

      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' || req.url !== revisionPath) return next();
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(currentRevision());
      });
    },
    transformIndexHtml() {
      return [
        {
          tag: 'script',
          injectTo: 'head',
          children: `(() => {
  const initial = ${JSON.stringify(currentRevision())};
  let pending = false;
  let reloading = false;
  async function check() {
    if (pending || reloading || document.hidden) return;
    pending = true;
    try {
      const response = await fetch(${JSON.stringify(revisionPath)}, {
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) return;
      const revision = await response.text();
      if (!/^[0-9a-f-]{36}:[0-9]+$/.test(revision) || revision === initial) return;
      reloading = true;
      location.reload();
    } catch {
      // A connection interruption leaves the current page in place.
    } finally {
      pending = false;
    }
  }
  setInterval(check, 2500);
  window.addEventListener('online', check);
  document.addEventListener('visibilitychange', check);
})();`,
        },
      ];
    },
  };
}
