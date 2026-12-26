/// <reference types="vite/client" />
import type { Bridge } from "./lib";

declare global {
  interface Window { bridge: Bridge }
}
