import { getBezierPath, getSmoothStepPath, Position } from '@xyflow/react';
import type { RoadmapDetail, RoadmapEdgePayload, RoadmapNodePayload } from './api';

const fontFamily = '"IBM Plex Sans", sans-serif';
const labelFont = `600 14px ${fontFamily}`;
const descriptionFont = `400 12px ${fontFamily}`;
const labelLineHeight = 19;
const descriptionLineHeight = 17;
const stepWidth = 240;
const stepPaddingX = 17;
const stepPaddingY = 13;
const descriptionGap = 4;
const padding = 24;
const maxImageSide = 8192;
const maxImagePixels = 16_000_000;
const canvasColors = {
  neutral: '#fafaf8',
  surface: '#ffffff',
  border: '#dcdedf',
  primary: '#0f1112',
  secondary: '#6f7478',
  accent: '#00a36c',
};
const stepRadius = 8;

interface Step {
  x: number;
  y: number;
  height: number;
  label: string[];
  description: string[];
}

type Bounds = [left: number, top: number, right: number, bottom: number];

export function roadmapPngFilename(title: string): string {
  const basename = [...title.replace(/[<>:"/\\|?*]/g, '-')]
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .slice(0, 60)
    .join('')
    .replace(/^[. ]+|[. ]+$/g, '');
  const isReserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(basename);
  return `${isReserved ? '_' : ''}${basename || 'roadmap'}.png`;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string): string[] {
  const maxWidth = stepWidth - 2 * stepPaddingX;
  const lines: string[] = [];
  let line = '';

  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) {
      line = next;
      continue;
    }

    if (line) lines.push(line);
    if (ctx.measureText(word).width <= maxWidth) {
      line = word;
      continue;
    }

    line = '';
    for (const character of word) {
      if (line && ctx.measureText(line + character).width > maxWidth) {
        lines.push(line);
        line = '';
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function measureStep(ctx: CanvasRenderingContext2D, node: RoadmapNodePayload): Step {
  ctx.font = labelFont;
  const label = wrapText(ctx, node.data.label);
  ctx.font = descriptionFont;
  const description = wrapText(ctx, node.data.description ?? '');
  const height =
    2 * stepPaddingY +
    label.length * labelLineHeight +
    (description.length ? descriptionGap + description.length * descriptionLineHeight : 0);

  return { ...node.position, height, label, description };
}

function computePathBounds(svgPath: string, fallback: Bounds): Bounds {
  const numbers = svgPath.match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)?.map(Number) ?? [];
  if (numbers.length < 2) return fallback;
  let left = fallback[0];
  let top = fallback[1];
  let right = fallback[2];
  let bottom = fallback[3];
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    const x = numbers[i]!;
    const y = numbers[i + 1]!;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return [left, top, right, bottom];
}

function createConnection(edge: RoadmapEdgePayload, source: Step, target: Step) {
  const sourceX = source.x + stepWidth / 2;
  const sourceY = source.y + source.height;
  const targetX = target.x + stepWidth / 2;
  const targetY = target.y;
  const getPath = edge.type === 'default' ? getBezierPath : getSmoothStepPath;
  const [svgPath] = getPath({
    sourceX,
    sourceY,
    sourcePosition: Position.Bottom,
    targetX,
    targetY,
    targetPosition: Position.Top,
  });
  const bounds = computePathBounds(svgPath, [
    Math.min(sourceX, targetX - 4),
    Math.min(sourceY, targetY - 8),
    Math.max(sourceX, targetX + 4),
    Math.max(sourceY, targetY),
  ]);
  return {
    path: new Path2D(svgPath),
    bounds,
    targetX,
    targetY,
    animated: Boolean(edge.animated),
  };
}

function drawStep(ctx: CanvasRenderingContext2D, step: Step) {
  ctx.beginPath();
  ctx.roundRect(step.x, step.y, stepWidth, step.height, stepRadius);
  ctx.fillStyle = canvasColors.surface;
  ctx.fill();
  ctx.strokeStyle = canvasColors.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  const x = step.x + stepPaddingX;
  const y = step.y + stepPaddingY;
  ctx.font = labelFont;
  ctx.fillStyle = canvasColors.primary;
  step.label.forEach((line, index) => ctx.fillText(line, x, y + index * labelLineHeight));
  ctx.font = descriptionFont;
  ctx.fillStyle = canvasColors.secondary;
  const descriptionY = y + step.label.length * labelLineHeight + descriptionGap;
  step.description.forEach((line, index) =>
    ctx.fillText(line, x, descriptionY + index * descriptionLineHeight),
  );
}

export async function renderRoadmapPngBlob({
  nodes,
  edges,
}: Pick<RoadmapDetail, 'nodes' | 'edges'>): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ tạo ảnh PNG.');

  const steps = new Map(nodes.map((node) => [node.id, measureStep(ctx, node)]));
  const connections = edges.flatMap((edge) => {
    const source = steps.get(edge.source);
    const target = steps.get(edge.target);
    return source && target ? [createConnection(edge, source, target)] : [];
  });
  const bounds: Bounds[] = [
    ...Array.from(steps.values(), ({ x, y, height }): Bounds => [x, y, x + stepWidth, y + height]),
    ...connections.map(({ bounds: edgeBounds }) => edgeBounds),
  ];
  if (!bounds.length) bounds.push([0, 0, 272, 112]);

  const left = Math.min(...bounds.map(([x]) => x)) - padding;
  const top = Math.min(...bounds.map(([, y]) => y)) - padding;
  const width = Math.max(...bounds.map(([, , x]) => x)) + padding - left;
  const height = Math.max(...bounds.map(([, , , y]) => y)) + padding - top;
  const scale = Math.min(
    1,
    maxImageSide / Math.max(width, height),
    Math.sqrt(maxImagePixels / (width * height)),
  );
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.fillStyle = canvasColors.neutral;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);

  ctx.lineWidth = 1.75;
  ctx.strokeStyle = canvasColors.secondary;
  ctx.fillStyle = canvasColors.accent;
  for (const { path, animated, targetX, targetY } of connections) {
    ctx.setLineDash(animated ? [5, 5] : []);
    ctx.stroke(path);
    ctx.beginPath();
    ctx.moveTo(targetX, targetY);
    ctx.lineTo(targetX - 4, targetY - 8);
    ctx.lineTo(targetX + 4, targetY - 8);
    ctx.closePath();
    ctx.fill();
  }
  ctx.setLineDash([]);
  ctx.textBaseline = 'top';
  for (const step of steps.values()) drawStep(ctx, step);

  if (!steps.size) {
    ctx.font = labelFont;
    ctx.fillStyle = canvasColors.secondary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Roadmap chưa có bước', 136, 56);
  }

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không thể xuất ảnh PNG từ trình duyệt.'));
    }, 'image/png');
  });
}
