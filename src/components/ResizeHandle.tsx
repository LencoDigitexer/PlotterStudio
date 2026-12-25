import { useRef } from 'react';

interface ResizeHandleProps {
  direction?: 'left' | 'right'; // 'right' = panel is to the left (dragging right widens it); 'left' = panel is to the right (dragging left widens it)
  onResize: (deltaPx: number) => void;
  className?: string;
  title?: string;
}

export function ResizeHandle({
  direction = 'right',
  onResize,
  className = '',
  title = 'Потяните, чтобы изменить ширину панели',
}: ResizeHandleProps) {
  const lastXRef = useRef<number | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    lastXRef.current = e.clientX;
    e.currentTarget.setPointerCapture(e.pointerId);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lastXRef.current === null) return;
    const dx = e.clientX - lastXRef.current;
    if (dx !== 0) {
      lastXRef.current = e.clientX;
      onResize(direction === 'right' ? dx : -dx);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lastXRef.current === null) return;
    lastXRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      title={title}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className={`group w-[6px] -mx-[2px] shrink-0 cursor-col-resize relative z-20 flex items-center justify-center touch-none ${className}`}
    >
      <div className="w-[2px] h-full bg-transparent group-hover:bg-[#00ae42] group-active:bg-[#00ae42] transition-colors" />
    </div>
  );
}
