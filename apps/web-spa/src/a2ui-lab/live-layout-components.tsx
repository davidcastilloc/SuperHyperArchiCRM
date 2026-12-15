import type { CSSProperties } from 'react';
import type { BaseComponentProps } from '@json-render/react';

type GapSize = 'none' | 'sm' | 'md' | 'lg' | 'xl';

const GAP_MAP: Record<GapSize, string> = {
  none: '0px',
  sm: '0.75rem',
  md: '1rem',
  lg: '1.5rem',
  xl: '2rem',
};

export interface ResponsiveGridProps {
  columns?: number | null;
  gap?: GapSize | null;
}

export function ResponsiveGridField({ props, children }: BaseComponentProps<ResponsiveGridProps>) {
  const cols = Math.max(1, Math.min(4, Number(props.columns ?? 2)));
  const gap = GAP_MAP[props.gap ?? 'md'] ?? GAP_MAP.md;
  const style: CSSProperties = { gap };
  return (
    <div data-a2ui-grid={String(cols)} style={style} className="grid w-full min-w-0 items-stretch">
      {children}
    </div>
  );
}

export interface ResponsiveStackProps {
  direction?: 'horizontal' | 'vertical' | null;
  gap?: GapSize | null;
  align?: 'start' | 'center' | 'end' | 'stretch' | null;
  justify?: 'start' | 'center' | 'end' | 'between' | 'around' | null;
}

export function ResponsiveStackField({ props, children }: BaseComponentProps<ResponsiveStackProps>) {
  const isRow = props.direction === 'horizontal';
  const gap = GAP_MAP[props.gap ?? 'md'] ?? GAP_MAP.md;
  const alignItems = isRow
    ? (props.align === 'start' ? 'flex-start' : props.align === 'end' ? 'flex-end' : 'center')
    : 'stretch';
  const justifyContent = props.justify === 'between' ? 'space-between' : props.justify === 'around' ? 'space-around' : props.justify === 'center' ? 'center' : props.justify === 'end' ? 'flex-end' : 'flex-start';

  const style: CSSProperties = {
    display: 'flex',
    flexDirection: isRow ? 'row' : 'column',
    flexWrap: isRow ? 'wrap' : 'nowrap',
    alignItems,
    justifyContent,
    gap,
    width: '100%',
    minWidth: 0,
  };

  return (
    <div data-a2ui-stack={isRow ? 'horizontal' : 'vertical'} style={style}>
      {children}
    </div>
  );
}
