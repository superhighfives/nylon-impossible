/**
 * The soft drop shadow every composited window and device sits on, shared by
 * generate.ts's composites and mac-shots.ts's App Store desktop.
 */

import sharp from "sharp";

const SHADOW_OFFSET_Y = 18;
const SHADOW_BLUR = 24;
const SHADOW_OPACITY = 0.14;

export async function withDropShadow(
  buf: Buffer,
): Promise<{ image: Buffer; padLeft: number; padTop: number }> {
  const meta = await sharp(buf).metadata();
  const w = meta.width ?? 960;
  const h = meta.height ?? 600;

  const padLeft = SHADOW_BLUR * 2;
  const padTop = SHADOW_BLUR * 2;
  const padRight = SHADOW_BLUR * 2;
  const padBottom = SHADOW_BLUR * 2 + SHADOW_OFFSET_Y;
  const totalW = w + padLeft + padRight;
  const totalH = h + padTop + padBottom;

  // Grayscale blur of the alpha channel avoids premultiplied-alpha fringes.
  const windowAlpha = await sharp(buf).extractChannel(3).toBuffer();

  const alphaPadded = await sharp(windowAlpha)
    .extend({
      top: padTop + SHADOW_OFFSET_Y,
      bottom: SHADOW_BLUR * 2,
      left: padLeft,
      right: padRight,
      background: { r: 0, g: 0, b: 0 },
    })
    .png()
    .toBuffer();

  const { data: blurredGrey, info: blurInfo } = await sharp(alphaPadded)
    .blur(SHADOW_BLUR)
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = blurInfo.channels;
  const shadowData = Buffer.alloc(totalW * totalH * 4, 0);
  for (let i = 0; i < totalW * totalH; i++) {
    shadowData[i * 4 + 3] = Math.round(
      (blurredGrey[i * ch] as number) * SHADOW_OPACITY,
    );
  }

  const shadow = await sharp(shadowData, {
    raw: { width: totalW, height: totalH, channels: 4 },
  })
    .png()
    .toBuffer();

  const result = await sharp(shadow)
    .composite([{ input: buf, left: padLeft, top: padTop }])
    .png()
    .toBuffer();

  return { image: result, padLeft, padTop };
}
