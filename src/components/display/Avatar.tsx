/**
 * Avatar: a round picture on Base UI Avatar. The image shows once it loads; until then, or when it
 * fails, the initials of `name` show, and a person glyph stands in when the name has no letters.
 */
import { Avatar as BaseAvatar } from '@base-ui/react/avatar';
import { User } from '../../icons';

export type AvatarSize = 'sm' | 'md' | 'lg';

export interface AvatarProps {
  /** Accessible name; also the source of the initials fallback. */
  name: string;
  src?: string;
  size?: AvatarSize;
  className?: string;
}

/** First letter of the first and last word, uppercased: "Alex Rivera" -> "AR", "alex" -> "A". */
export function initialsOf(name: string): string {
  const letters = name.trim().split(/\s+/).map((word) => word.match(/\p{L}/u)?.[0]).filter((letter) => letter !== undefined);
  const first = letters[0] ?? '';
  const last = letters.length > 1 ? (letters[letters.length - 1] ?? '') : '';
  return (first + last).toUpperCase();
}

export function Avatar({ name, src, size = 'md', className = '' }: AvatarProps) {
  const initials = initialsOf(name);
  const label = name.trim();
  // An unnamed role="img" is announced as an unlabeled image, so a nameless avatar is decorative.
  const a11y = label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true };
  return (
    <BaseAvatar.Root {...a11y} className={`kit-avatar shape-circle ${className}`.trim()} data-size={size}>
      <BaseAvatar.Image src={src} alt="" className="kit-avatar__image" />
      <BaseAvatar.Fallback className="kit-avatar__fallback" aria-hidden="true">
        {initials || <User weight="fill" className="kit-avatar__glyph" data-testid="avatar-glyph" />}
      </BaseAvatar.Fallback>
    </BaseAvatar.Root>
  );
}
