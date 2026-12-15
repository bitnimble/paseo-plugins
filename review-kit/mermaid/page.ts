import type { SvgDocument } from "svgdom";
import { messageOf } from "../shared/errors";
import { type Drawing, MermaidDrawer } from "./draw";
import type { MermaidOutcome, MermaidPageMessage, MermaidRequest } from "./messages";

// This plugin typechecks without the DOM library.
interface CanvasElement {
  width: number;
  height: number;
  getContext(kind: "2d"): {
    fillStyle: string;
    fillRect(x: number, y: number, width: number, height: number): void;
    drawImage(image: Image, x: number, y: number, width: number, height: number): void;
  } | null;
  toDataURL(type: "image/png"): string;
}
interface PageDocument extends SvgDocument {
  createElement(name: "canvas"): CanvasElement;
  createElement(name: string): ReturnType<SvgDocument["createElement"]>;
}
declare const document: PageDocument;
declare const window: {
  readonly parent: { postMessage(message: MermaidPageMessage, origin: string): void };
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void;
  addEventListener(type: "load", listener: () => void): void;
};
declare class Image {
  src: string;
  decode(): Promise<void>;
}

const FONT = { family: 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif', size: 16 };
/** Points to pixels, the largest first; a smaller one only when the larger won't fit in a message or on the device. */
const PNG_SCALES = [2, 1];
/** Under Paseo's 4 MB message cap, with room for the rest of the message. */
const MAX_URI_CHARS = 3_900_000;

const drawer = new MermaidDrawer(document, FONT, "strict");
let queue = Promise.resolve();

window.addEventListener("message", ({ data }) => {
  if (!isRequest(data)) return;
  // One at a time: drawings share the one document.
  queue = queue.then(() =>
    outcomeOf(data).then(
      (outcome) => window.parent.postMessage({ type: "outcome", id: data.id, outcome }, "*"),
      (error: unknown) => window.parent.postMessage({ type: "failed", id: data.id, reason: messageOf(error) }, "*"),
    ),
  );
});
window.addEventListener("load", () => window.parent.postMessage({ type: "ready" }, "*"));

async function outcomeOf(request: MermaidRequest): Promise<MermaidOutcome> {
  const drawing = request.kind === "diff" ? await drawer.diff(request) : await drawer.draw(request);
  if (drawing.status !== "ready") return drawing;
  const svgUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing.svg)}`;
  if (request.format === "svg") return pictured(drawing, svgUri);
  for (const scale of PNG_SCALES) {
    const png = await rasterize(svgUri, drawing.width, drawing.height, scale, request.palette.background);
    // A canvas past the device's limit gives "data:," rather than throwing.
    if (png.startsWith("data:image/png") && png.length <= MAX_URI_CHARS) return pictured(drawing, png);
  }
  return unavailable("The diagram is too large to show.");
}

function pictured(drawing: Drawing & { status: "ready" }, uri: string): MermaidOutcome {
  if (uri.length > MAX_URI_CHARS) return unavailable("The diagram is too large to show.");
  const { width, height, truncated } = drawing;
  return { status: "ready", uri, width, height, truncated };
}

async function rasterize(svgUri: string, width: number, height: number, scale: number, background: string): Promise<string> {
  const image = new Image();
  image.src = svgUri;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  if (context == null) throw new Error("This device can't draw diagrams as pictures.");
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png");
}

function isRequest(data: unknown): data is MermaidRequest {
  return typeof data === "object" && data != null && "kind" in data && (data.kind === "diff" || data.kind === "draw");
}

function unavailable(reason: string): MermaidOutcome {
  return { status: "unavailable", reason };
}
