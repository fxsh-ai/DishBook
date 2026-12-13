/**
 * Vite plugin for a two-page build: the landing page at `/` and the app's SPA under a path prefix.
 * In dev and preview, any extensionless request under the prefix is served the app's index.html,
 * matching the `/app/* /app/index.html 200` rule in public/_redirects on Cloudflare Pages.
 */
const appFallbackMiddleware = (prefix) => (req, _res, next) => {
  const pathname = (req.url ?? '').split('?')[0];
  const underPrefix = pathname === prefix || pathname.startsWith(`${prefix}/`);
  const isDocument = !pathname.slice(pathname.lastIndexOf('/') + 1).includes('.');
  if (underPrefix && isDocument && req.method === 'GET') {
    const query = (req.url ?? '').slice(pathname.length);
    req.url = `${prefix}/index.html${query}`;
  }
  next();
};

export function appPathFallback(prefix = '/app') {
  return {
    name: 'app-path-fallback',
    configureServer(server) {
      server.middlewares.use(appFallbackMiddleware(prefix));
    },
    configurePreviewServer(server) {
      server.middlewares.use(appFallbackMiddleware(prefix));
    },
  };
}
