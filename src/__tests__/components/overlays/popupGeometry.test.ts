import { afterEach, describe, it, expect } from 'vitest';
import { SIDE_OFFSET_PX, fieldSideOffset } from '../../../components/overlays/popupGeometry';

/** Places an element at a fixed top so the clearance math has real geometry to read. */
function placeAt(el: HTMLElement, top: number) {
  el.getBoundingClientRect = () => ({ top, bottom: top, left: 0, right: 0, width: 120, height: 20, x: 0, y: top, toJSON: () => ({}) });
}

function fieldWithLabel(labelTop: number, triggerTop: number, labelHidden = false) {
  const field = document.createElement('div');
  field.className = 'kit-field';
  const label = document.createElement('label');
  label.className = 'kit-field-label';
  const trigger = document.createElement('button');
  field.append(label, trigger);
  document.body.append(field);
  placeAt(label, labelTop);
  if (labelHidden) label.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
  placeAt(trigger, triggerTop);
  return trigger;
}

afterEach(() => { document.body.innerHTML = ''; });

describe('fieldSideOffset', () => {
  it('keeps the normal gap below the field', () => {
    expect(fieldSideOffset({ side: 'bottom' }, fieldWithLabel(100, 130))).toBe(SIDE_OFFSET_PX);
  });

  it('clears the measured label height when the list flips above a labelled field', () => {
    expect(fieldSideOffset({ side: 'top' }, fieldWithLabel(100, 130))).toBe(SIDE_OFFSET_PX + 30);
  });

  it('ignores a hidden label instead of measuring its empty box', () => {
    expect(fieldSideOffset({ side: 'top' }, fieldWithLabel(100, 130, true))).toBe(SIDE_OFFSET_PX);
  });

  it('keeps the normal gap above a trigger with no field label', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    expect(fieldSideOffset({ side: 'top' }, trigger)).toBe(SIDE_OFFSET_PX);
    expect(fieldSideOffset({ side: 'top' }, null)).toBe(SIDE_OFFSET_PX);
  });
});
