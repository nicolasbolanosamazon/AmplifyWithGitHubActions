// Configuración de Next.js. Amplify (Gen 3) lee headers() y aplica cada regla en el borde (edge),
// también a los archivos estáticos y a las páginas prerenderizadas (Requirement 13.1).
// En Amplify Gen 3 las cabeceras solo pueden definirse en el framework: no hay customHttp.yml
// ni cabeceras en amplify.jsonc.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const isDev = process.env.NODE_ENV === 'development';

// En desarrollo, Next.js necesita 'unsafe-eval' para la recarga en caliente. Nunca en producción.
const scriptSrc = isDev ? "script-src 'self' 'unsafe-eval'" : "script-src 'self'";

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  scriptSrc,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

export const SECURITY_HEADERS = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'geolocation=(), camera=(), microphone=(), payment=(), usb=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Adaptador nativo de Amplify (Next.js 16.2+): `next build` escribe la salida desplegable en .amplify/.
  adapterPath: require.resolve('@aws-amplifygen3/adapter-nextjs'),
  reactStrictMode: true,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  async headers() {
    // Sin condiciones has/missing: Amplify no las aplica y el build fallaría.
    return [{ source: '/:path*', headers: SECURITY_HEADERS }];
  },
};

export default nextConfig;
