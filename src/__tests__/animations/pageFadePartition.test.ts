import { describe, it, expect } from 'vitest';
import { tagPageFadeSurfaces, PAGE_FADE_ATTR } from '../../animations/pageFadePartition';

/** Ids of the elements tagged to fade, in document order. */
function tagged(root: Element) {
  return Array.from(root.querySelectorAll(`[${PAGE_FADE_ATTR}]`)).map((el) => el.id);
}

function layerFrom(html: string) {
  const layer = document.createElement('div');
  layer.innerHTML = html;
  return layer;
}

describe('tagPageFadeSurfaces', () => {
  it('fades each outermost glass surface and each glass-free block, never a block holding glass', () => {
    const layer = layerFrom(`
      <section id="holder">
        <h1 id="heading"><span id="heading-text">Title</span></h1>
        <div id="card" class="glass-card"><div id="nested" class="glass-card"></div><p id="card-text"></p></div>
        <div id="row">
          <button id="button" class="btn"></button>
          <span id="label"></span>
          <button id="glass-icon" class="icon-btn" data-fill="glass"><span id="glyph"></span></button>
        </div>
      </section>
      <footer id="footer"><p id="footer-text"></p></footer>
      <div id="inline-glass" style="backdrop-filter: blur(8px)"><span id="inline-text"></span></div>
    `);

    tagPageFadeSurfaces(layer);

    // A box and its text share one opacity; glass inside glass rides its parent's fade.
    expect(tagged(layer).sort()).toEqual(['button', 'card', 'footer', 'glass-icon', 'heading', 'inline-glass', 'label'].sort());
  });

  it('retags from scratch, so content that changed since the last switch is partitioned afresh', () => {
    const layer = layerFrom(`<div id="block"><p id="text"></p></div>`);
    tagPageFadeSurfaces(layer);
    expect(tagged(layer)).toEqual(['block']);

    const glass = document.createElement('div');
    glass.id = 'glass';
    glass.className = 'glass';
    layer.querySelector('#block')!.appendChild(glass);
    tagPageFadeSurfaces(layer);

    // The block now holds glass, so fading it would make it the glass's backdrop root.
    expect(tagged(layer).sort()).toEqual(['glass', 'text']);
  });
});
