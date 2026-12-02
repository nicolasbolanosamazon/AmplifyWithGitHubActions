// Página ficticia de la prueba de concepto. Todo su contenido es sintético.
// VITE_COMMIT_SHA es el único VITE_* del proyecto y su valor es público (GITHUB_SHA).
// No leer otras variables VITE_*: quedan incrustadas en el bundle público.

export function getVersion(env = import.meta.env) {
  const value = env?.VITE_COMMIT_SHA;
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : 'dev';
}

export default function App({ version = getVersion() }) {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 720, margin: '4rem auto', padding: '0 1rem' }}>
      <h1>Tienda Ficticia</h1>
      <p>
        Página de ejemplo de una empresa inventada. Sirve para probar un despliegue estático
        desde GitHub Actions hacia AWS Amplify Hosting con autenticación OIDC.
      </p>
      <p>
        Versión: <code data-testid="version">{version}</code>
      </p>
    </main>
  );
}
