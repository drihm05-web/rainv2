import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Eraser } from 'lucide-react';

interface SignatureCanvasProps {
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
}

const LOGICAL_HEIGHT = 156;

function drawBaseline(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.fillStyle = '#F6EFE0';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = 'rgba(6, 20, 43, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(16, height - 28);
  ctx.lineTo(width - 16, height - 28);
  ctx.stroke();
}

/**
 * Lightweight, zero-dependency HTML5 canvas signature pad supporting mouse, stylus,
 * and touch via Pointer Events. Keeps strokes intact across parent re-renders and
 * outputs a crisp PNG data URL for private archiving.
 */
export function SignatureCanvas({ onChange, disabled = false }: SignatureCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onChangeRef = useRef(onChange);
  const drawingRef = useRef(false);
  const hasInkRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);
  const logicalSizeRef = useRef<{ width: number; height: number }>({
    width: 480,
    height: LOGICAL_HEIGHT,
  });
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  const initOrResizeCanvas = useCallback((preserveInk: boolean) => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const nextWidth = Math.max(260, Math.round(container.clientWidth || canvas.clientWidth || 480));
    const prevWidth = logicalSizeRef.current.width;
    if (canvas.width > 0 && Math.abs(nextWidth - prevWidth) < 2 && preserveInk) {
      return;
    }

    let snapshot: HTMLCanvasElement | null = null;
    if (preserveInk && hasInkRef.current && canvas.width > 0 && canvas.height > 0) {
      snapshot = document.createElement('canvas');
      snapshot.width = canvas.width;
      snapshot.height = canvas.height;
      const snapCtx = snapshot.getContext('2d');
      snapCtx?.drawImage(canvas, 0, 0);
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    logicalSizeRef.current = { width: nextWidth, height: LOGICAL_HEIGHT };
    canvas.width = Math.round(nextWidth * dpr);
    canvas.height = Math.round(LOGICAL_HEIGHT * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBaseline(ctx, nextWidth, LOGICAL_HEIGHT);

    if (snapshot) {
      ctx.drawImage(snapshot, 0, 0, nextWidth, LOGICAL_HEIGHT);
    } else {
      hasInkRef.current = false;
      setHasInk(false);
    }
  }, []);

  useEffect(() => {
    initOrResizeCanvas(false);
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      initOrResizeCanvas(true);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [initOrResizeCanvas]);

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      const { width, height } = logicalSizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawBaseline(ctx, width, height);
    }
    drawingRef.current = false;
    lastPtRef.current = null;
    hasInkRef.current = false;
    setHasInk(false);
    onChangeRef.current(null);
  };

  const getPoint = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const { width, height } = logicalSizeRef.current;
    const scaleX = rect.width > 0 ? width / rect.width : 1;
    const scaleY = rect.height > 0 ? height / rect.height : 1;
    return {
      x: Math.max(0, Math.min(width, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(height, (e.clientY - rect.top) * scaleY)),
    };
  };

  const applyPenStyle = (ctx: CanvasRenderingContext2D) => {
    ctx.strokeStyle = '#06142B';
    ctx.fillStyle = '#06142B';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }

    const pt = getPoint(e);
    drawingRef.current = true;
    lastPtRef.current = pt;

    applyPenStyle(ctx);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 1.2, 0, Math.PI * 2);
    ctx.fill();

    if (!hasInkRef.current) {
      hasInkRef.current = true;
      setHasInk(true);
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || disabled) return;
    if (e.pointerType === 'mouse' && e.buttons === 0) {
      finishStroke(e);
      return;
    }
    e.preventDefault();
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getPoint(e);
    const prev = lastPtRef.current || pt;

    applyPenStyle(ctx);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    const midX = (prev.x + pt.x) / 2;
    const midY = (prev.y + pt.y) / 2;
    ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();

    lastPtRef.current = pt;
  };

  const finishStroke = (e?: PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    lastPtRef.current = null;
    if (e && canvasRef.current) {
      try {
        if (canvasRef.current.hasPointerCapture(e.pointerId)) {
          canvasRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
    }
    if (hasInkRef.current && canvasRef.current) {
      onChangeRef.current(canvasRef.current.toDataURL('image/png'));
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-[#C7B897]">
        <span>Draw your signature below (mouse, stylus, or finger):</span>
        <button
          type="button"
          onClick={clearCanvas}
          disabled={disabled}
          className="inline-flex items-center gap-1 rounded-sm border border-[#D4A857]/30 px-2 py-0.5 text-[10px] text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
        >
          <Eraser className="h-3 w-3" aria-hidden="true" />
          Clear
        </button>
      </div>
      <div
        ref={containerRef}
        className="overflow-hidden rounded-sm border border-[#D4A857]/45 bg-[#F6EFE0] select-none"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          aria-label="Digital signature pad"
          className="block h-[156px] w-full cursor-crosshair touch-none select-none"
        />
      </div>
      {!hasInk ? (
        <p className="text-[10px] text-[#C7B897]/80">
          Signature canvas is empty. Draw your signature above before submitting.
        </p>
      ) : (
        <p className="text-[10px] text-[#34D399]">
          Signature captured. Type your full legal name and tick the consent box below.
        </p>
      )}
    </div>
  );
}
