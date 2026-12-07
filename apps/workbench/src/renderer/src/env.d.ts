import type { MurasakiDesktopApi } from "../../shared/ipc-types.js";

declare global {
  interface Window {
    murasaki: MurasakiDesktopApi;
  }
}
