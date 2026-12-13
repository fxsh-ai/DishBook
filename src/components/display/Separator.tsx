/**
 * Separator: a hairline on Base UI Separator, horizontal between stacked groups or vertical between
 * inline ones. It uses --color-separator, the only colour meant for dividing rows.
 */
import { Separator as BaseSeparator } from '@base-ui/react/separator';

export interface SeparatorProps {
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}

export function Separator({ orientation = 'horizontal', className = '' }: SeparatorProps) {
  return <BaseSeparator orientation={orientation} className={`kit-separator ${className}`.trim()} />;
}
