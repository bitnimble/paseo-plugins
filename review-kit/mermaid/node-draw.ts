// First: installs the DOM globals mermaid reads as it loads.
import { FONT_FAMILY, FONT_SIZE, document } from "./node-shim";
import { MermaidDrawer } from "./draw";

/** For tests: draws on svgdom in Node, where the page draws in a browser. */
export const drawer = new MermaidDrawer(document, { family: FONT_FAMILY, size: FONT_SIZE }, "loose");
