import type { PersonColor } from '@workberry/core/planning';
import clsx from 'clsx';
import { initials } from '../../lib/planView';

const SIZES = { sm: 'h-5 w-5 text-[9px]', md: 'h-7 w-7 text-[11px]', lg: 'h-9 w-9 text-sm' };

/** A person's initials in their colour. The name goes beside it or in `title`; colour alone never says who. */
export function PersonBadge({ name, color, size = 'md', dark = false, className }: { name: string; color: PersonColor; size?: keyof typeof SIZES; dark?: boolean; className?: string }) {
  return (
    <span
      title={name}
      className={clsx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold', SIZES[size], className)}
      style={{ background: dark ? color.dark : color.light, color: color.ink }}
    >
      {initials(name)}
    </span>
  );
}
