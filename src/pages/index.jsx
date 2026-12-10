import Head from 'next/head';
import Home from '../components/Home.jsx';

// Página estática (prerenderizada en el build). Se usa el Pages Router porque su salida HTML
// no contiene scripts en línea ejecutables, lo que permite una Content-Security-Policy con
// script-src 'self' sin 'unsafe-inline' (Requirement 13.3).
export default function IndexPage() {
  return (
    <>
      <Head>
        <title>Tienda Ficticia - Prueba de concepto</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <Home />
    </>
  );
}
