import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { Eraser } from 'lucide-react';

interface SignatureCanvasProps {
  onChange: (dataUrl: string | null) => void;
  disabled?: boolean;
}

/**
 * Lightweight, zero-dependency HTML5 canvas signature pad supporting mouse, stylus,
 * and touch via Pointer Events. Outputs a crisp PNG data URL for secure private storage.
 */
export function SignatureCanvas({ onChange, disabled = false }: SignatureCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const hasInkRef = useRef(false);
  const [hasInk, setHasInk] = useState(false);

  const setupCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(280, Math.round(rect.width));
    const height = 148;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Clean ivory signing surface for crisp archived legibility
    ctx.fillStyle = '#F6EFE0';
    ctx.fillRect(0, 0, width, height);
    // Subtle baseline guide
    ctx.strokeStyle = 'rgba(6, 20, 43, 0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(16, height - 28);
    ctx.lineTo(width - 16, height - 28);
    ctx.stroke();

    ctx.strokeStyle = '#06142B';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    hasInkRef.current = false;
    setHasInk(false);
    onChange(null);
  }, [onChange]);

  useEffect(() => {
    setupCanvas();
  }, [setupCanvas]);

  const getPoint = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
    drawingRef.current = true;
    ctx.strokeStyle = '#06142B';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
    ctx.stroke();
    hasInkRef.current = true;
    setHasInk(true);
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || disabled) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const finishStroke = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (hasInkRef.current && canvasRef.current) {
      onChange(canvasRef.current.toDataURL('image/png'));
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-[#C7B897]">
        <span>Draw your signature below (mouse or finger):</span>
        <button
          type="button"
          onClick={setupCanvas}
          disabled={disabled}
          className="inline-flex items-center gap-1 rounded-sm border border-[#D4A857]/30 px-2 py-0.5 text-[10px] text-[#EED084] hover:border-[#EED084] disabled:opacity-50"
        >
          <Eraser className="h-3 w-3" aria-hidden="true" />
          Clear
        </button>
      </div>
      <div className="overflow-hidden rounded-sm border border-[#D4A857]/45 bg-[#F6EFE0]">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerLeave={finishStroke}
          onPointerCancel={finishStroke}
          aria-label="Digital signature pad"
          className="block h-[148px] w-full cursor-crosshair touch-none"
        />
      </div>
      {!hasInk && (
        <p className="text-[10px] text-[#C7B897]/80">
          Signature canvas is empty. Draw your signature above before submitting.
        </p>
      )}
    </div>
  );
}
