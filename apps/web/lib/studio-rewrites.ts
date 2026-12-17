// The studio navigates with history.pushState. Only the server resolves these URLs.
const bridges = new Map([
  ['/.well-known/oauth-protected-resource/api/mcp', '/api/__compor_bridge/discovery/oauth-protected-resource/api/mcp'],
  ['/auth/callback', '/api/__compor_bridge/auth/callback'],
  ['/auth/session', '/api/__compor_bridge/auth/session'],
  ['/auth/sign-in', '/api/__compor_bridge/auth/sign-in'],
  ['/auth/sign-out', '/api/__compor_bridge/auth/sign-out'],
  ['/favicon.ico', '/api/__compor_bridge/favicon'],
  ['/oauth/consent', '/api/__compor_bridge/oauth/consent'],
  ['/oauth/decision', '/api/__compor_bridge/oauth/decision'],
]);

export function studioDestination(pathname:string) {
  if (pathname === '/projetos' || pathname.startsWith('/projetos/')) return '/';
  return bridges.get(pathname);
}

export function publicStudioPath(pathname:string) {
  for (const [source, destination] of bridges) if (destination === pathname) return source;
  return pathname;
}
