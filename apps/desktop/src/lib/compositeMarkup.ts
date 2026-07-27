import { MARKUP_STROKE, arrowHeadPoints, freehandSegments, type MarkupShape } from "@/lib/markupShapes";

// Replays a shape list onto an existing 2D context. Takes the context rather than creating
// one so it stays unit-testable against a mock in jsdom, which has no canvas implementation.
export function drawShapesToContext(ctx: CanvasRenderingContext2D, shapes: MarkupShape[]): void {
  ctx.save();
  ctx.strokeStyle = MARKUP_STROKE.color;
  ctx.lineWidth = MARKUP_STROKE.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const shape of shapes) {
    switch (shape.kind) {
      case "rect":
        ctx.strokeRect(shape.x, shape.y, shape.width, shape.height);
        break;
      case "arrow": {
        const [barbA, barbB] = arrowHeadPoints(shape.x1, shape.y1, shape.x2, shape.y2, MARKUP_STROKE.arrowHeadSize);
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
        const first = shape.points[0];
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (const point of freehandSegments(shape.points)) {
          ctx.lineTo(point.x, point.y);
        }
        ctx.stroke();
        break;
      }
    }
  }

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
