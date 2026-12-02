// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import App, { getVersion } from './App.jsx';

afterEach(cleanup);

describe('App', () => {
  it('muestra el título, la descripción y el identificador de versión', () => {
    render(<App version="abc1234" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tienda Ficticia');
    expect(screen.getByText(/despliegue estático/i)).toBeTruthy();
    expect(screen.getByTestId('version').textContent).toBe('abc1234');
  });

  it('usa "dev" cuando VITE_COMMIT_SHA no está definido', () => {
    expect(getVersion({})).toBe('dev');
    expect(getVersion({ VITE_COMMIT_SHA: '' })).toBe('dev');
    expect(getVersion({ VITE_COMMIT_SHA: 'f00ba4' })).toBe('f00ba4');
  });
});
