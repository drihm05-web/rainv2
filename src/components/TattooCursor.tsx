import { useEffect, useRef, useState } from 'react';
import { useRouter } from '../lib/router.tsx';

/**
 * Progressive desktop-only rotary tattoo machine cursor.
 * Active only when: (pointer: fine) and (hover: hover) and min-width: 1024px,
 * respects prefers-reduced-motion, yields to native controls, inputs, modals, and /admin.
 */
export function TattooCursor() {
  const { pathname } = useRouter();
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const [enabled, setEnabled] = useState(false);

  const isAdminRoute = pathname.startsWith('/admin');

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mqPointer = window.matchMedia('(pointer: fine) and (hover: hover) and (min-width: 1024px)');
    const mqMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    const evaluate = () => {
      const ok = mqPointer.matches && !mqMotion.matches && !isAdminRoute;
      setEnabled(ok);
      if (ok) {
        document.body.classList.add('rsi-cursor-active');
      } else {
        document.body.classList.remove('rsi-cursor-active');
      }
    };

    evaluate();
    mqPointer.addEventListener('change', evaluate);
    mqMotion.addEventListener('change', evaluate);

    return () => {
      document.body.classList.remove('rsi-cursor-active');
      mqPointer.removeEventListener('change', evaluate);
      mqMotion.removeEventListener('change', evaluate);
    };
  }, [isAdminRoute]);

  useEffect(() => {
    if (!enabled) return;

    let rafId = 0;
    let targetX = -100;
    let targetY = -100;
    let currX = -100;
    let currY = -100;
    let isPressed = false;
    let isYielding = false;
    let isInside = false;

    const shouldYield = (el: EventTarget | null): boolean => {
      if (!(el instanceof Element)) return false;
      return Boolean(
        el.closest(
          'input, textarea, select, [contenteditable="true"], [role="dialog"], [data-native-cursor="true"], table'
        )
      );
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      isInside = true;
      targetX = e.clientX;
      targetY = e.clientY;
      isYielding = shouldYield(e.target);
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      isPressed = true;
      if (!shouldYield(e.target)) {
        window.setTimeout(() => {
          isPressed = false;
        }, 120);
      }
    };

    const onUp = () => {
      isPressed = false;
    };

    const onLeave = () => {
      isInside = false;
    };

    const tick = () => {
      currX += (targetX - currX) * 0.35;
      currY += (targetY - currY) * 0.35;

      const el = cursorRef.current;
      if (el) {
        const buzzX = isPressed ? Math.sin(performance.now() * 0.9) * 1.4 : 0;
        const buzzY = isPressed ? Math.cos(performance.now() * 0.9) * 1.4 : 0;
        el.style.transform = `translate3d(${currX + buzzX}px, ${currY + buzzY}px, 0) rotate(${isPressed ? '-16deg' : '-24deg'})`;
        el.style.opacity = isInside && !isYielding ? '1' : '0';
      }
      rafId = window.requestAnimationFrame(tick);
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('pointerup', onUp, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointerleave', onLeave);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div
      ref={cursorRef}
      aria-hidden="true"
      className="pointer-events-none fixed left-0 top-0 z-[100] opacity-0 transition-opacity duration-150 will-change-transform"
      style={{ marginLeft: '-2px', marginTop: '-2px' }}
    >
      {/* Minimal rotary tattoo pen SVG angled with needle tip exactly at hotspot (0,0) */}
      <svg width="34" height="34" viewBox="0 0 36 36" fill="none">
        {/* Fine ink tip / needle */}
        <line x1="2" y1="2" x2="9" y2="9" stroke="#EED084" strokeWidth="1.4" strokeLinecap="round" />
        {/* Cartridge nozzle */}
        <path d="M8.5 8.5 L14 11 L11 14 Z" fill="#D4A857" stroke="#06142B" strokeWidth="0.6" />
        {/* Grip */}
        <rect
          x="12"
          y="10.2"
          width="9"
          height="5.2"
          rx="1.6"
          transform="rotate(45 12 10.2)"
          fill="#0B1F3D"
          stroke="#D4A857"
          strokeWidth="1.1"
        />
        {/* Rotary body */}
        <rect
          x="18.2"
          y="16.4"
          width="11"
          height="5.2"
          rx="2"
          transform="rotate(45 18.2 16.4)"
          fill="#D4A857"
          stroke="#8F6426"
          strokeWidth="0.9"
        />
      </svg>
    </div>
  );
}
