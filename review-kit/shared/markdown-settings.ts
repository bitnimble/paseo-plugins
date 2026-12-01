import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const markdownSettings = defineSettings({
  id: "markdown",
  scope: "host",
  version: 1,
  schema: z.object({
    webImages: z.boolean().default(true),
  }),
});
