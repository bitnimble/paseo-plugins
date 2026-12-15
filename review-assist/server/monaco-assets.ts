import { textChunk } from "../kit/server/chunks";
import type { MonacoAsset } from "../shared/protocol";
import css from "./monaco/editor.css.txt";
import script from "./monaco/editor.js.txt";
import worker from "./monaco/worker.js.txt";

const ASSETS: Readonly<Record<MonacoAsset, string>> = { script, css, worker };

export function monacoChunk(asset: MonacoAsset, offset: number): { text: string; total: number } {
  return textChunk(ASSETS[asset], offset);
}
