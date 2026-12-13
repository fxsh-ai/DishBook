import type { ReactNode } from 'react';
import { UI, uiAttr } from './uiRegistry';

export interface SectionHeaderProps {
  children: ReactNode;
  id?: string;
  className?: string;
  as?: 'h2' | 'h3' | 'p';
}

/** Shared small-caps section heading used above grouped content on every page. */
export function SectionHeader({ children, id, className = '', as: Tag = 'h2' }: SectionHeaderProps) {
  return (
    <Tag id={id} {...uiAttr(UI.sectionHeader)} className={`section-header ${className}`.trim()}>
      {children}
    </Tag>
  );
}
