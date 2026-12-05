import * as pdfjsLib from "./vendor/pdf.mjs";
window.pdfjsLib = pdfjsLib;
await import("./engine.js");
await import("./app.js");
window.gapAppReady = true;
