import { describe, expect, it } from 'vitest';
import { findInlineScripts } from '../check-inline-scripts.mjs';

describe('findInlineScripts', () => {
  it('acepta scripts externos y bloques de datos JSON', () => {
    const html = [
      '<script src="/_next/static/chunks/main.js" defer=""></script>',
      '<script defer="" noModule="" src="/p.js"></script>',
      '<script id="__NEXT_DATA__" type="application/json">{"a":1}</script>',
    ].join('\n');
    expect(findInlineScripts(html)).toEqual([]);
  });

  it('detecta un script en línea ejecutable con su línea', () => {
    const html = '<html>\n<body>\n<script>(globalThis.X||[]).push(1)</script>';
    expect(findInlineScripts(html)).toEqual([{ line: 3 }]);
  });

  it('detecta scripts de tipo module en línea y manejadores onclick', () => {
    const html = '<script type="module">import a from "/a.js"</script>\n<button onclick="go()">x</button>';
    const found = findInlineScripts(html);
    expect(found).toHaveLength(2);
    expect(found[1]).toMatchObject({ handler: true, line: 2 });
  });
});
