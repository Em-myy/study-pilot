import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const iconsDir = path.join(process.cwd(), "public", "icons");
const appDir = path.join(process.cwd(), "/app");

const buildSvg = (size, { paddingRatio = 0.0, rounded = false } = {}) => {
  const rx = rounded ? Math.round(size * 0.22) : 0;
  const fontSize = Math.round(size * (0.42 - paddingRatio * 0.35));
  const barY = Math.round(size * (0.72 - paddingRatio * 0.1));
  const barW = Math.round(size * (0.44 - paddingRatio * 0.35));
  const barH = Math.max(4, Math.round(size * 0.05));

  return Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <rect width="${size}" height="${size}" rx="${rx}" fill="#0f172a" />
      <text
        x="50%"
        y="54%"
        text-anchor="middle"
        dominant-baseline="middle"
        font-family="system-ui, -apple-system, Segoe UI, sans-serif"
        font-size="${fontSize}"
        font-weight="700"
        fill="#ffffff"
      >SP</text>
      <rect
        x="${Math.round((size - barW) / 2)}"
        y="${barY}"
        width="${barW}"
        height="${barH}"
        rx="${Math.round(barH / 2)}"
        fill="#2563eb"
      />
    </svg>
  `);
};

const main = async () => {
  await fs.mkdir(iconsDir, { recursive: true });

  await sharp(buildSvg(192, { rounded: true }))
    .png()
    .toFile(path.join(iconsDir, "icon-192.png"));

  await sharp(buildSvg(512, { rounded: true }))
    .png()
    .toFile(path.join(iconsDir, "icon-512.png"));

  // Maskable icon: full-bleed solid background with safe inner padding
  await sharp(buildSvg(512, { paddingRatio: 0.25, rounded: false }))
    .png()
    .toFile(path.join(iconsDir, "maskable-icon-512.png"));

  // iOS apple-touch-icon: full-bleed solid background (iOS clips corners itself)
  await sharp(buildSvg(180, { paddingRatio: 0.12, rounded: false }))
    .png()
    .toFile(path.join(appDir, "apple-icon.png"));

  console.log("Generated StudyPilot PWA icons.");
};

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
