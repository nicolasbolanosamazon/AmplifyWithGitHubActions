// Página ficticia de la prueba de concepto. Todo su contenido es sintético.
// NEXT_PUBLIC_COMMIT_SHA es la única variable NEXT_PUBLIC_* del proyecto y su valor es público (GITHUB_SHA).
// No leer otras variables NEXT_PUBLIC_*: quedan incrustadas en el bundle público.

export function getVersion(value = process.env.NEXT_PUBLIC_COMMIT_SHA) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : 'dev';
}

export default function Home({ version = getVersion() }) {
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 720, margin: '4rem auto', padding: '0 1rem' }}>
      <h1>Tienda Ficticia</h1>
      <p>
        Página de ejemplo de una empresa inventada. Sirve para probar un despliegue desde GitHub Actions
        hacia AWS Amplify (Gen 3) con autenticación OIDC.
      </p>
      <p>
        Versión: <code data-testid="version">{version}</code>
      </p>
    </main>
  );
}
