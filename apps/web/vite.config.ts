/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const DEFAULT_API_URL = 'http://localhost:3000/api/v1';

/**
 * The Content-Security-Policy for the built site. Only applied to production builds: the Vite dev
 * server injects inline scripts for hot reload, which a strict policy would (correctly) block.
 * The same policy should also be sent as an HTTP header by the host (see docs/web.md), because
 * `frame-ancestors` only works as a header.
 */
export function contentSecurityPolicy(apiUrl: string): string {
  const api = new URL(apiUrl);
  const apiOrigin = api.origin;
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
    "worker-src 'none'",
  ];
  // Only for an https API: upgrading would break a local http://localhost preview.
  if (api.protocol === 'https:') directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}

function cspPlugin(apiUrl: string): Plugin {
  return {
    name: 'dtpos-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<!--CSP-->',
        `<meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy(apiUrl)}" />`,
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiUrl = env.VITE_API_URL || DEFAULT_API_URL;
  return {
    plugins: [react(), cspPlugin(apiUrl)],
    build: {
      sourcemap: false,
      // Keep everything as files: no inline data: scripts that a strict CSP would block.
      assetsInlineLimit: 0,
    },
    server: { port: 5173, strictPort: true },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  };
});
