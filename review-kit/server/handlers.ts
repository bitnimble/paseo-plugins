import type { PluginServerContext } from "@getpaseo/plugin/server";
import mermaidPage from "../mermaid/page.js.txt";
import {
  imageRpc,
  markdownRpc,
  mermaidPageRpc,
  paletteRpc,
  stateChangeRpc,
  stateRpc,
  submitRpc,
} from "../shared/protocol";
import { submitReview } from "./agents";
import { textChunk } from "./chunks";
import { syntaxPalette } from "./highlight";
import { markdownSettings } from "../shared/markdown-settings";
import { readImage } from "./images";
import { markdownDiff } from "./markdown";
import { handlePacked } from "./packed";
import { ReviewStates } from "./review-state";
import { cacheDirectory } from "./slots";

/** `rootOf` is the directory a review target's comment paths are relative to. */
export function handleReviews(
  server: PluginServerContext,
  pluginId: string,
  rootOf: (directory: string) => Promise<string>,
): void {
  const states = new ReviewStates(cacheDirectory(pluginId));
  handlePacked(server, stateRpc, (input) => states.read(input));
  handlePacked(server, stateChangeRpc, ({ change, ...target }) => states.apply(target, change));
  server.handle(submitRpc, (input, { paseo }) => submitReview(paseo, states, input, rootOf));
  handlePacked(server, markdownRpc, ({ before, after }) => markdownDiff(before, after));
  handlePacked(server, mermaidPageRpc, ({ offset }) => textChunk(mermaidPage, offset));
  server.handle(paletteRpc, ({ scheme }) => ({ colors: syntaxPalette(scheme) }));
  server.handle(imageRpc, ({ path }) => readImage(path));
  server.registerSettings(markdownSettings);
}
