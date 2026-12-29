import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import sharp from 'sharp';

const output = resolve('public/favicon.ico');
await mkdir(dirname(output), { recursive: true });

// 16×16, 32-bit RGBA Windows ICO in the K-M emerald and gold palette.
const width = 16;
const height = 16;
const xorBytes = width * height * 4;
const maskBytes = height * 4;
const dibBytes = 40 + xorBytes + maskBytes;
const ico = Buffer.alloc(6 + 16 + dibBytes);
ico.writeUInt16LE(0, 0);
ico.writeUInt16LE(1, 2);
ico.writeUInt16LE(1, 4);
ico[6] = width; ico[7] = height; ico[8] = 0; ico[9] = 0;
ico.writeUInt16LE(1, 10); ico.writeUInt16LE(32, 12);
ico.writeUInt32LE(dibBytes, 14); ico.writeUInt32LE(22, 18);
const dib = 22;
ico.writeUInt32LE(40, dib); ico.writeInt32LE(width, dib + 4);
ico.writeInt32LE(height * 2, dib + 8); ico.writeUInt16LE(1, dib + 12);
ico.writeUInt16LE(32, dib + 14); ico.writeUInt32LE(0, dib + 16);
ico.writeUInt32LE(xorBytes, dib + 20); ico.writeInt32LE(2835, dib + 24);
ico.writeInt32LE(2835, dib + 28); ico.writeUInt32LE(0, dib + 32); ico.writeUInt32LE(0, dib + 36);
const bg = [12,17,7,255], emerald = [129,185,16,255], gold = [55,175,212,255];
const k = ['10001','10010','10100','11000','10100','10010','10001'];
const m = ['10001','11011','10101','10101','10001','10001','10001'];
for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
  let color = bg;
  if (x >= 2 && x <= 6 && y >= 4 && y <= 10 && k[y - 4]?.[x - 2] === '1') color = emerald;
  if (x >= 9 && x <= 13 && y >= 4 && y <= 10 && m[y - 4]?.[x - 9] === '1') color = gold;
  ico.set(color, dib + 40 + ((height - 1 - y) * width + x) * 4);
}
await writeFile(output, ico);
const socialSvg = await readFile(resolve('public/og-image.svg'));
await sharp(socialSvg).resize(1200, 630).png({ compressionLevel: 9 }).toFile(resolve('public/og-image.png'));
console.log('Generated public/favicon.ico and public/og-image.png');
