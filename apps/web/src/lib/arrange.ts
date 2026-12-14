/** Pure geometry for the editor's alignment tools. Works on absolute boxes. */

export interface Box {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type Axis = 'horizontal' | 'vertical';

type XY = { x: number; y: number };

/** New top-left positions so all boxes share one edge or centre line. */
export function align(boxes: Box[], mode: AlignMode): Map<string, XY> {
  const out = new Map<string, XY>();
  if (boxes.length < 2) return out;
  const minX = Math.min(...boxes.map((b) => b.x));
  const maxX = Math.max(...boxes.map((b) => b.x + b.width));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxY = Math.max(...boxes.map((b) => b.y + b.height));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  for (const b of boxes) {
    let { x, y } = b;
    switch (mode) {
      case 'left':
        x = minX;
        break;
      case 'center':
        x = cx - b.width / 2;
        break;
      case 'right':
        x = maxX - b.width;
        break;
      case 'top':
        y = minY;
        break;
      case 'middle':
        y = cy - b.height / 2;
        break;
      case 'bottom':
        y = maxY - b.height;
        break;
    }
    out.set(b.id, { x, y });
  }
  return out;
}

/**
 * Spreads boxes so the gaps between neighbours are equal along one axis.
 * The outermost boxes stay where they are; needs at least three boxes.
 */
export function distribute(boxes: Box[], axis: Axis): Map<string, XY> {
  const out = new Map<string, XY>();
  if (boxes.length < 3) return out;
  const pos = axis === 'horizontal' ? 'x' : 'y';
  const size = axis === 'horizontal' ? 'width' : 'height';
  const sorted = [...boxes].sort((a, b) => a[pos] + a[size] / 2 - (b[pos] + b[size] / 2));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const span = last[pos] + last[size] - first[pos];
  const used = sorted.reduce((sum, b) => sum + b[size], 0);
  const gap = (span - used) / (sorted.length - 1);
  let cursor = first[pos];
  for (const b of sorted) {
    out.set(b.id, axis === 'horizontal' ? { x: cursor, y: b.y } : { x: b.x, y: cursor });
    cursor += b[size] + gap;
  }
  return out;
}
