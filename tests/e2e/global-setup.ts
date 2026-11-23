import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import QRCode from "qrcode";

export const QR_TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
export const QR_PAYLOAD = `BSL1:${QR_TOKEN}`;
export const FAKE_VIDEO = path.join(process.cwd(), "tests/e2e/.generated/qr.y4m");
export const BLANK_VIDEO = path.join(process.cwd(), "tests/e2e/.generated/blank.y4m");

/** Writes a YUV4MPEG2 video of a QR code for Chromium's fake camera. */
function writeY4m(file: string, text: string | null) {
  const W = 640;
  const H = 480;
  const y = Buffer.alloc(W * H, 235); // white
  if (text) {
    const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
    const n = qr.modules.size;
    const scale = Math.floor(380 / (n + 8));
    const size = (n + 8) * scale;
    const ox = Math.floor((W - size) / 2) + 4 * scale;
    const oy = Math.floor((H - size) / 2) + 4 * scale;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!qr.modules.get(r, c)) continue;
        for (let dy = 0; dy < scale; dy++) y.fill(16, (oy + r * scale + dy) * W + ox + c * scale, (oy + r * scale + dy) * W + ox + (c + 1) * scale);
      }
    }
  }
  const uv = Buffer.alloc((W / 2) * (H / 2), 128);
  const frame = Buffer.concat([Buffer.from("FRAME\n"), y, uv, uv]);
  const header = Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`);
  writeFileSync(file, Buffer.concat([header, ...Array.from({ length: 10 }, () => frame)]));
}

export default async function globalSetup() {
  mkdirSync(path.dirname(FAKE_VIDEO), { recursive: true });
  writeY4m(FAKE_VIDEO, QR_PAYLOAD);
  writeY4m(BLANK_VIDEO, null);
}
