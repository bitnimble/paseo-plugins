import type { PluginServerContext } from "@getpaseo/plugin/server";
import { handleReviews } from "../kit/server/handlers";
import { documentRpc, readRpc } from "../shared/protocol";
import { locateDocument, readDocument } from "./document";

export default function contribute(server: PluginServerContext): () => void {
  handleReviews(server, "markdown-review", async (directory) => directory);
  server.handle(documentRpc, ({ path }) => locateDocument(path));
  server.handle(readRpc, ({ path }) => readDocument(path));
  return () => {};
}
