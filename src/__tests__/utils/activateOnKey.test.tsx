import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { activateOnKey } from '../../utils/activateOnKey';

function renderSurface(onClick: () => void) {
  render(
    <div role="group" aria-label="surface" tabIndex={0} onClick={onClick} onKeyDown={activateOnKey}>
      <input aria-label="inner" />
    </div>,
  );
  return screen.getByRole('group', { name: 'surface' });
}

describe('activateOnKey', () => {
  it.each(['{Enter}', ' '])('clicks the surface on %s', async (key) => {
    const onClick = vi.fn();
    renderSurface(onClick).focus();
    await userEvent.keyboard(key);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('ignores other keys', async () => {
    const onClick = vi.fn();
    renderSurface(onClick).focus();
    await userEvent.keyboard('a');
    expect(onClick).not.toHaveBeenCalled();
  });

  it('leaves keys typed in a child control alone', async () => {
    const onClick = vi.fn();
    renderSurface(onClick);
    screen.getByRole('textbox', { name: 'inner' }).focus();
    await userEvent.keyboard('{Enter} ');
    expect(onClick).not.toHaveBeenCalled();
  });
});
