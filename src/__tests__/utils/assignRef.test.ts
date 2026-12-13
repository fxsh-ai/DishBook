import { describe, it, expect, vi } from 'vitest';
import { assignRef } from '../../utils/assignRef';

describe('assignRef', () => {
  it('calls a callback ref with the node and with null', () => {
    const ref = vi.fn();
    const node = document.createElement('div');
    assignRef(ref, node);
    assignRef(ref, null);
    expect(ref.mock.calls).toEqual([[node], [null]]);
  });

  it('writes an object ref', () => {
    const ref = { current: null as HTMLElement | null };
    const node = document.createElement('div');
    assignRef(ref, node);
    expect(ref.current).toBe(node);
  });

  it('accepts a null ref', () => {
    expect(() => assignRef(null, document.createElement('div'))).not.toThrow();
  });
});
