import type {
  createCanvas as createCanvasFn,
  GlobalFonts as GlobalFontsType,
  Path2D as CanvasPath2D,
  SKRSContext2D,
} from '@napi-rs/canvas';
import { getBezierPath, getSmoothStepPath, Position } from '@xyflow/system';
import type { RoadmapDetail } from '../db/roadmaps.js';
import { HttpError } from './http-error.js';
import { roadmapPngFonts } from './roadmap-png-fonts.js';
import type { RoadmapEdge, RoadmapNode } from './roadmap-validation.js';

interface CanvasModule {
  createCanvas: typeof createCanvasFn;
  GlobalFonts: typeof GlobalFontsType;
  Path2D: typeof CanvasPath2D;
}

let canvasModulePromise: Promise<CanvasModule> | null = null;
let fontsRegistered = false;

async function loadCanvasModule(): Promise<CanvasModule> {
  if (!canvasModulePromise) {
    canvasModulePromise = import('@napi-rs/canvas').catch(() => {
      canvasModulePromise = null;
      throw new HttpError(
        503,
        'PNG_RENDERER_UNAVAILABLE',
        'Máy chủ chưa hỗ trợ tạo ảnh PNG trực tiếp.',
      );
    });
  }
  const canvasModule = await canvasModulePromise;
  if (!fontsRegistered) {
    for (const { family, data } of roadmapPngFonts) {
      if (!canvasModule.GlobalFonts.register(data, family)) {
        throw new HttpError(
          503,
          'PNG_RENDERER_UNAVAILABLE',
          'Máy chủ chưa hỗ trợ tạo ảnh PNG trực tiếp.',
        );
      }
    }
    fontsRegistered = true;
  }
  return canvasModule;
}

const fontFamily = '"Betterflow Latin", "Betterflow Vietnamese", sans-serif';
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
// Match the AI Labs canvas tokens in client/src/styles/tokens.css.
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

function wrapText(ctx: SKRSContext2D, text: string): string[] {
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

function measureStep(ctx: SKRSContext2D, node: RoadmapNode): Step {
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

function createConnection(
  Path2DCtor: typeof CanvasPath2D,
  edge: RoadmapEdge,
  source: Step,
  target: Step,
) {
  const targetX = target.x + stepWidth / 2;
  const targetY = target.y;
  const getPath = edge.type === 'default' ? getBezierPath : getSmoothStepPath;
  const [path] = getPath({
    sourceX: source.x + stepWidth / 2,
    sourceY: source.y + source.height,
    sourcePosition: Position.Bottom,
    targetX,
    targetY,
    targetPosition: Position.Top,
  });
  return { path: new Path2DCtor(path), targetX, targetY, animated: edge.animated };
}

function drawStep(ctx: SKRSContext2D, step: Step) {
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

export async function renderRoadmapPng({
  nodes,
  edges,
}: Pick<RoadmapDetail, 'nodes' | 'edges'>): Promise<Buffer> {
  const { createCanvas, Path2D } = await loadCanvasModule();
  const canvas = createCanvas(1, 1);
  const ctx = canvas.getContext('2d');
  const steps = new Map(nodes.map((node) => [node.id, measureStep(ctx, node)]));
  const connections = edges.flatMap((edge) => {
    const source = steps.get(edge.source);
    const target = steps.get(edge.target);
    return source && target ? [createConnection(Path2D, edge, source, target)] : [];
  });
  const bounds: Bounds[] = [
    ...Array.from(steps.values(), ({ x, y, height }): Bounds => [x, y, x + stepWidth, y + height]),
    ...connections.map(({ path }) => path.computeTightBounds()),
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
  return canvas.encode('png');
}
