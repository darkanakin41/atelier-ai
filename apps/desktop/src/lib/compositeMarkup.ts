import {
  MARKUP_ARROW_HEAD_SIZE,
  MARKUP_COLORS,
  MARKUP_PIN_RADIUS,
  MARKUP_TEXT_FONT_SIZE,
  arrowHeadPoints,
  freehandSegments,
  pinNumber,
  type MarkupShape,
} from "@/lib/markupShapes";

// Replays a shape list onto an existing 2D context. Takes the context rather than creating
// one so it stays unit-testable against a mock in jsdom, which has no canvas implementation.
export function drawShapesToContext(ctx: CanvasRenderingContext2D, shapes: MarkupShape[]): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  shapes.forEach((shape, i) => {
    switch (shape.kind) {
      case "rect":
        ctx.strokeStyle = MARKUP_COLORS[shape.color];
        ctx.lineWidth = shape.strokeWidth;
        ctx.strokeRect(shape.x, shape.y, shape.width, shape.height);
        break;
      case "arrow": {
        ctx.strokeStyle = MARKUP_COLORS[shape.color];
        ctx.lineWidth = shape.strokeWidth;
        const [barbA, barbB] = arrowHeadPoints(shape.x1, shape.y1, shape.x2, shape.y2, MARKUP_ARROW_HEAD_SIZE);
        ctx.beginPath();
        ctx.moveTo(shape.x1, shape.y1);
        ctx.lineTo(shape.x2, shape.y2);
        ctx.moveTo(barbA.x, barbA.y);
        ctx.lineTo(shape.x2, shape.y2);
        ctx.lineTo(barbB.x, barbB.y);
        ctx.stroke();
        break;
      }
      case "freehand": {
        if (shape.points.length === 0) break;
        ctx.strokeStyle = MARKUP_COLORS[shape.color];
        ctx.lineWidth = shape.strokeWidth;
        const first = shape.points[0];
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (const point of freehandSegments(shape.points)) {
          ctx.lineTo(point.x, point.y);
        }
        ctx.stroke();
        break;
      }
      case "pin": {
        ctx.fillStyle = MARKUP_COLORS[shape.color];
        ctx.beginPath();
        ctx.arc(shape.x, shape.y, MARKUP_PIN_RADIUS, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 12px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(pinNumber(shapes, i)), shape.x, shape.y);
        break;
      }
      case "text": {
        ctx.font = `600 ${MARKUP_TEXT_FONT_SIZE}px sans-serif`;
        ctx.textAlign = "start";
        ctx.textBaseline = "alphabetic";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#ffffff";
        ctx.strokeText(shape.text, shape.x, shape.y);
        ctx.fillStyle = MARKUP_COLORS[shape.color];
        ctx.fillText(shape.text, shape.x, shape.y);
        break;
      }
    }
  });

  ctx.restore();
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to decode the screenshot for markup compositing"));
    image.src = dataUrl;
  });
}

// Burns `shapes` into `dataUrl` at the PNG's natural size — a 1:1 replay, since shapes are
// already stored in natural image pixels. With no shapes the input is returned untouched so
// an un-annotated export stays byte-identical rather than being re-encoded.
export async function compositeAnnotatedPng(dataUrl: string, shapes: MarkupShape[]): Promise<string> {
  if (shapes.length === 0) return dataUrl;

  const image = await loadImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Failed to acquire a 2D canvas context for markup compositing");

  ctx.drawImage(image, 0, 0);
  drawShapesToContext(ctx, shapes);
  return canvas.toDataURL("image/png");
}
