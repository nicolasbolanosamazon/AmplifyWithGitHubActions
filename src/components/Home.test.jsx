// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Home, { getVersion } from './Home.jsx';

afterEach(cleanup);

describe('Home', () => {
  it('muestra el título, la descripción y el identificador de versión', () => {
    render(<Home version="abc1234" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tienda Ficticia');
    expect(screen.getByText(/AWS Amplify \(Gen 3\)/)).toBeTruthy();
    expect(screen.getByTestId('version').textContent).toBe('abc1234');
  });

  it('usa "dev" cuando NEXT_PUBLIC_COMMIT_SHA no está definido', () => {
    expect(getVersion(undefined)).toBe('dev');
    expect(getVersion('')).toBe('dev');
    expect(getVersion('f00ba4')).toBe('f00ba4');
  });
});
