import { createLocalStorage } from "@ui-sdk/core";

import { createAppearance } from "@/lib/appearance-state";

const BOARD_THEMES = ["glass", "liquid"] as const;

/** The board's look, kept in this browser: each origin, so the live board and a snapshot file each keep their own. */
export const createBoardAppearance = () =>
  createAppearance({
    colorScheme: "system",
    theme: "glass",
    themes: BOARD_THEMES,
    storage: {
      colorScheme: createLocalStorage("nf-board.color-scheme"),
      density: createLocalStorage("nf-board.density"),
      theme: createLocalStorage("nf-board.theme"),
    },
  });

export type BoardAppearance = ReturnType<typeof createBoardAppearance>;
