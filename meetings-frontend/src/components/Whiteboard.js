import React, { useRef, useEffect, useState, useCallback } from 'react';
import {
  Pencil,
  Eraser,
  Minus,
  Square,
  Circle,
  ArrowUpRight,
  Undo2,
  Trash2,
  Download,
} from 'lucide-react';
import './Whiteboard.css';

const COLORS = ['#111827', '#ef4444', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6'];

const renderStroke = (ctx, stroke, width, height) => {
  if (!stroke) return;
  const x0 = stroke.x0 * width;
  const y0 = stroke.y0 * height;
  const x1 = stroke.x1 * width;
  const y1 = stroke.y1 * height;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = stroke.lineWidth || 4;
  ctx.strokeStyle = stroke.tool === 'eraser' ? '#ffffff' : stroke.color || '#111827';

  ctx.beginPath();
  if (stroke.tool === 'rect') {
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  } else if (stroke.tool === 'circle') {
    const rx = Math.abs(x1 - x0) / 2;
    const ry = Math.abs(y1 - y0) / 2;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (stroke.tool === 'arrow') {
    const headLen = Math.max(10, (stroke.lineWidth || 4) * 3);
    const angle = Math.atan2(y1 - y0, x1 - x0);
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.lineTo(
      x1 - headLen * Math.cos(angle - Math.PI / 6),
      y1 - headLen * Math.sin(angle - Math.PI / 6)
    );
    ctx.moveTo(x1, y1);
    ctx.lineTo(
      x1 - headLen * Math.cos(angle + Math.PI / 6),
      y1 - headLen * Math.sin(angle + Math.PI / 6)
    );
    ctx.stroke();
  } else {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();
};

const Whiteboard = ({ socket, roomId }) => {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const strokesRef = useRef([]);
  const isDrawingRef = useRef(false);
  const startPointRef = useRef(null);
  const lastPointRef = useRef(null);
  const batchIdRef = useRef(null);

  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState('#111827');
  const [lineWidth, setLineWidth] = useState(4);
  const [remoteCursors, setRemoteCursors] = useState({});

  const redrawAll = useCallback((previewStroke = null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    strokesRef.current.forEach((s) => renderStroke(ctx, s, canvas.width, canvas.height));
    if (previewStroke) {
      renderStroke(ctx, previewStroke, canvas.width, canvas.height);
    }
  }, []);

  // Keep canvas bitmap synced with container size without losing strokes
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const resizeCanvas = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      canvas.width = Math.floor(rect.width);
      canvas.height = Math.floor(rect.height);
      redrawAll();
    };

    resizeCanvas();
    const observer = new ResizeObserver(resizeCanvas);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [redrawAll]);

  // Socket listeners for whiteboard sync & cursors
  useEffect(() => {
    if (!socket) return;

    const handleDraw = (stroke) => {
      strokesRef.current.push(stroke);
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        renderStroke(ctx, stroke, canvas.width, canvas.height);
      }
    };

    const handleHistory = (history) => {
      strokesRef.current = Array.isArray(history) ? history : [];
      redrawAll();
    };

    const handleClear = () => {
      strokesRef.current = [];
      redrawAll();
    };

    const handleCursor = ({ userId, username, x, y }) => {
      setRemoteCursors((prev) => ({
        ...prev,
        [userId]: { username, x, y, updatedAt: Date.now() },
      }));
    };

    socket.on('whiteboard-draw', handleDraw);
    socket.on('whiteboard-history', handleHistory);
    socket.on('whiteboard-clear', handleClear);
    socket.on('whiteboard-cursor', handleCursor);

    const cursorCleanup = setInterval(() => {
      const now = Date.now();
      setRemoteCursors((prev) => {
        const next = {};
        Object.entries(prev).forEach(([uid, val]) => {
          if (now - val.updatedAt < 4000) next[uid] = val;
        });
        return next;
      });
    }, 2000);

    return () => {
      clearInterval(cursorCleanup);
      socket.off('whiteboard-draw', handleDraw);
      socket.off('whiteboard-history', handleHistory);
      socket.off('whiteboard-clear', handleClear);
      socket.off('whiteboard-cursor', handleCursor);
    };
  }, [socket, redrawAll]);

  const getNormalizedCoords = (e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const point = getNormalizedCoords(e);
    isDrawingRef.current = true;
    startPointRef.current = point;
    lastPointRef.current = point;
    batchIdRef.current = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  };

  const handlePointerMove = (e) => {
    const point = getNormalizedCoords(e);
    if (socket) {
      socket.emit('whiteboard-cursor', point);
    }

    if (!isDrawingRef.current) return;

    if (tool === 'pen' || tool === 'eraser') {
      const stroke = {
        tool,
        color,
        lineWidth: tool === 'eraser' ? lineWidth * 3 : lineWidth,
        x0: lastPointRef.current.x,
        y0: lastPointRef.current.y,
        x1: point.x,
        y1: point.y,
        batchId: batchIdRef.current,
      };
      strokesRef.current.push(stroke);
      const canvas = canvasRef.current;
      renderStroke(canvas.getContext('2d'), stroke, canvas.width, canvas.height);
      socket?.emit('whiteboard-draw', { roomId, ...stroke });
      lastPointRef.current = point;
    } else {
      // Live preview for shapes
      redrawAll({
        tool,
        color,
        lineWidth,
        x0: startPointRef.current.x,
        y0: startPointRef.current.y,
        x1: point.x,
        y1: point.y,
      });
    }
  };

  const handlePointerUp = (e) => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    if (tool !== 'pen' && tool !== 'eraser') {
      const point = getNormalizedCoords(e);
      const stroke = {
        tool,
        color,
        lineWidth,
        x0: startPointRef.current.x,
        y0: startPointRef.current.y,
        x1: point.x,
        y1: point.y,
        batchId: batchIdRef.current,
      };
      strokesRef.current.push(stroke);
      redrawAll();
      socket?.emit('whiteboard-draw', { roomId, ...stroke });
    }
  };

  const handleClear = () => {
    strokesRef.current = [];
    redrawAll();
    socket?.emit('whiteboard-clear');
  };

  const handleUndo = () => {
    socket?.emit('whiteboard-undo');
  };

  const handleExport = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Composite over white background so exported PNG is not transparent
    const temp = document.createElement('canvas');
    temp.width = canvas.width;
    temp.height = canvas.height;
    const tCtx = temp.getContext('2d');
    tCtx.fillStyle = '#ffffff';
    tCtx.fillRect(0, 0, temp.width, temp.height);
    tCtx.drawImage(canvas, 0, 0);

    const link = document.createElement('a');
    link.download = `whiteboard-${roomId}-${Date.now()}.png`;
    link.href = temp.toDataURL('image/png');
    link.click();
  };

  return (
    <div className="whiteboard-container">
      <div className="whiteboard-toolbar">
        <div className="toolbar-group">
          <button
            type="button"
            className={`wb-tool-btn ${tool === 'pen' ? 'active' : ''}`}
            onClick={() => setTool('pen')}
          >
            <Pencil size={14} /> Pen
          </button>
          <button
            type="button"
            className={`wb-tool-btn ${tool === 'line' ? 'active' : ''}`}
            onClick={() => setTool('line')}
          >
            <Minus size={14} /> Line
          </button>
          <button
            type="button"
            className={`wb-tool-btn ${tool === 'arrow' ? 'active' : ''}`}
            onClick={() => setTool('arrow')}
          >
            <ArrowUpRight size={14} /> Arrow
          </button>
          <button
            type="button"
            className={`wb-tool-btn ${tool === 'rect' ? 'active' : ''}`}
            onClick={() => setTool('rect')}
          >
            <Square size={14} /> Rect
          </button>
          <button
            type="button"
            className={`wb-tool-btn ${tool === 'circle' ? 'active' : ''}`}
            onClick={() => setTool('circle')}
          >
            <Circle size={14} /> Circle
          </button>
          <button
            type="button"
            className={`wb-tool-btn ${tool === 'eraser' ? 'active' : ''}`}
            onClick={() => setTool('eraser')}
          >
            <Eraser size={14} /> Eraser
          </button>
        </div>

        <div className="toolbar-group">
          <div className="color-palette">
            {COLORS.map((c) => (
              <div
                key={c}
                className={`color-swatch ${color === c && tool !== 'eraser' ? 'active' : ''}`}
                style={{ backgroundColor: c }}
                onClick={() => {
                  setColor(c);
                  if (tool === 'eraser') setTool('pen');
                }}
              />
            ))}
          </div>

          <select
            className="stroke-select"
            value={lineWidth}
            onChange={(e) => setLineWidth(Number(e.target.value))}
            aria-label="Stroke thickness"
          >
            <option value={2}>Thin (2px)</option>
            <option value={4}>Medium (4px)</option>
            <option value={8}>Bold (8px)</option>
            <option value={14}>Marker (14px)</option>
          </select>
        </div>

        <div className="toolbar-group">
          <button type="button" className="wb-tool-btn" onClick={handleUndo}>
            <Undo2 size={14} /> Undo
          </button>
          <button type="button" className="wb-tool-btn" onClick={handleExport}>
            <Download size={14} /> Export
          </button>
          <button type="button" className="wb-tool-btn danger" onClick={handleClear}>
            <Trash2 size={14} /> Clear
          </button>
        </div>
      </div>

      <div className="whiteboard-canvas-wrap" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />

        {Object.entries(remoteCursors).map(([uid, cursor]) => (
          <div
            key={uid}
            className="remote-cursor"
            style={{
              left: `${cursor.x * 100}%`,
              top: `${cursor.y * 100}%`,
            }}
          >
            <span className="remote-cursor-dot" />
            <span className="remote-cursor-label">{cursor.username}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default Whiteboard;
