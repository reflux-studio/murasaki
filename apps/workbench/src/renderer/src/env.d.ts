import type { PalladioDesktopApi } from "../../shared/ipc-types.js";

declare global {
  interface Window {
    palladio: PalladioDesktopApi;
  }
}
