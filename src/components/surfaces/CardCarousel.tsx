/**
 * CardCarousel: a sideways row of cards on native scroll with CSS scroll-snap. Touch and trackpads
 * scroll it directly; on pointer devices previous and next buttons page by one viewport of cards.
 * The buttons sit on the header row at the strip's trailing edge, beside the optional heading.
 */
import { Children, useEffect, useRef, useState, type ReactNode } from 'react';
import { CaretLeft, CaretRight } from '../../icons';
import { Button } from '../common/Button';

/** Share of the visible width one arrow press scrolls, so the partly visible card leads the next page. */
const PAGE_RATIO = 0.9;

export interface CardCarouselProps {
  /** Accessible name for the carousel region. */
  label: string;
  /** Visible title on the header row, e.g. "Featured lists". */
  heading?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** Whether the track can still scroll toward the start or end (1px tolerance for subpixel widths). */
export function scrollEdges(scrollLeft: number, scrollWidth: number, clientWidth: number) {
  return { atStart: scrollLeft <= 1, atEnd: scrollLeft + clientWidth >= scrollWidth - 1 };
}

export function CardCarousel({ label, heading, children, className = '' }: CardCarouselProps) {
  const trackRef = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ atStart: true, atEnd: false });
  const items = Children.toArray(children);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const update = () => setEdges(scrollEdges(track.scrollLeft, track.scrollWidth, track.clientWidth));
    update();
    track.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(track);
    return () => {
      track.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [items.length]);

  const page = (dir: -1 | 1) => {
    const track = trackRef.current;
    if (!track) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    track.scrollBy({ left: dir * track.clientWidth * PAGE_RATIO, behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <section className={`card-carousel ${className}`.trim()} aria-roledescription="carousel" aria-label={label}>
      <div className="card-carousel-head" data-heading={heading ? '' : undefined}>
        {heading ? <p className="card-carousel-heading">{heading}</p> : null}
        <div className="card-carousel-controls">
          <Button variant="secondary" className="card-carousel-btn" aria-label="Previous" disabled={edges.atStart} onClick={() => page(-1)} icon={<CaretLeft weight="bold" />} />
          <Button variant="secondary" className="card-carousel-btn" aria-label="Next" disabled={edges.atEnd} onClick={() => page(1)} icon={<CaretRight weight="bold" />} />
        </div>
      </div>
      <ul
        ref={trackRef}
        className="card-carousel-track"
        data-fade-start={!edges.atStart || undefined}
        data-fade-end={!edges.atEnd || undefined}
      >
        {items.map((child, i) => (
          <li key={i} className="card-carousel-item" aria-roledescription="slide" aria-label={`${i + 1} of ${items.length}`}>
            {child}
          </li>
        ))}
      </ul>
    </section>
  );
}
