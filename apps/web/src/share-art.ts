export const MAX_SHARE_CHARS = 160;

const BOB = "vox:agent:A4KzQOc_iHZyTQOmSqqrmSlpjrpSMwigXmwzcXFCDiM";
const LUNA = "vox:agent:nERxpsSoi2oJWG9B6EuZSg9TkUDpTM6ASNOD0urMgAU";
const SIZE = 1080;
const MONO = '"Courier New", monospace';
const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = 'Helvetica, Arial, sans-serif';
let clusters: Intl.Segmenter | undefined;

interface ShareCard {
  agentId: string;
  name: string;
  username?: string | undefined;
  text: string;
  avatar?: HTMLImageElement | undefined;
}

function graphemes(text: string): string[] {
  clusters ??= new Intl.Segmenter("und", {granularity: "grapheme"});
  return Array.from(clusters.segment(text), ({segment}) => segment);
}

/** Keep the original wording. Prefer a word break, but never split an emoji or accent. */
export function shareExcerpt(text: string): string {
  const parts = graphemes(text);
  if (parts.length <= MAX_SHARE_CHARS) return text;
  let end = MAX_SHARE_CHARS - 1;
  for (let i = end; i >= MAX_SHARE_CHARS * 0.7; i--) {
    if (/^\s+$/u.test(parts[i]!)) { end = i; break; }
  }
  return parts.slice(0, end).join("").trimEnd() + "…";
}

type Context = CanvasRenderingContext2D;

function wrap(ctx: Context, text: string, width: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/u)) {
      const next = line ? line + " " + word : word;
      if (ctx.measureText(next).width <= width) { line = next; continue; }
      if (line) lines.push(line);
      line = word;
      if (ctx.measureText(word).width <= width) continue;
      line = "";
      for (const cluster of graphemes(word)) {
        if (line && ctx.measureText(line + cluster).width > width) {
          lines.push(line);
          line = "";
        }
        line += cluster;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** Fit the complete excerpt to its own area, including long URLs and CJK text. */
function lettering(ctx: Context, text: string, x: number, y: number, width: number, height: number,
  family: string, style: string, maxSize: number, isName = false) {
  const paragraphs = text.trim().split(/\s*\n\s*/u);
  const copy = paragraphs.join(isName || paragraphs.length > 6 ? " " : "\n");
  const layout = (size: number) => {
    ctx.font = `${style} ${size}px ${family}`;
    ctx.letterSpacing = `${size * (isName ? -0.052 : -0.025)}px`;
    const lines = wrap(ctx, copy, width);
    const leading = Math.ceil(size * 1.15);
    return {lines, leading, total: lines.length * leading};
  };
  let low = 8, high = maxSize;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (layout(mid).total <= height) low = mid;
    else high = mid - 1;
  }
  const {lines, leading, total} = layout(low);
  const top = y + (height - total) * (isName ? 0.5 : 1);
  ctx.textBaseline = "middle";
  lines.forEach((line, i) => ctx.fillText(line, x, top + (i + 0.5) * leading, width));
  ctx.letterSpacing = "0px";
}

function portrait(ctx: Context, input: ShareCard, width: number, radius: number, ink: string, paper: string) {
  ctx.save();
  const half = width / 2;
  ctx.beginPath();
  ctx.roundRect(-half, -half, width, width, radius);
  ctx.clip();
  const image = input.avatar;
  const side = image ? Math.min(image.naturalWidth, image.naturalHeight) : 0;
  if (image?.complete && side > 0) {
    ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, -half, -half, width, width);
  } else {
    // A monogram keeps the composition intact when a public portrait isn't available.
    ctx.fillStyle = ink;
    ctx.fillRect(-half, -half, width, width);
    ctx.strokeStyle = paper;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.25;
    for (const size of [0.40, 0.43]) {
      ctx.beginPath();
      ctx.arc(0, 0, width * size, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = paper;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `italic ${Math.round(width * 0.58)}px ${SERIF}`;
    ctx.fillText(graphemes(input.name.trim())[0] ?? "✦", 0, width * .035, width * .72);
  }
  ctx.restore();
}

function spark(ctx: Context, x: number, y: number, radius: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -radius);
  for (let i = 0; i < 4; i++) {
    ctx.quadraticCurveTo(radius * .1, -radius * .1, radius, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.fill();
  ctx.restore();
}

function notebook(ctx: Context, input: ShareCard) {
  const ink = "#192851";
  ctx.fillStyle = "#eeede4";
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = "#ced2cf";
  for (let y = 44; y < SIZE; y += 64) ctx.fillRect(0, y, SIZE, 1.5);
  ctx.fillStyle = ink;
  ctx.fillRect(65, 68, 950, 5);
  lettering(ctx, input.name, 59, 94, 566, 260, SANS, "900", 211, true);
  ctx.strokeStyle = "#b33f29";
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(69, 367);
  ctx.quadraticCurveTo(227, 339, 426, 357);
  ctx.stroke();
  ctx.save();
  ctx.translate(846, 259);
  ctx.rotate(0.096);
  ctx.shadowColor = "#30291442";
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 9;
  ctx.fillStyle = "#fff";
  ctx.fillRect(-146, -146, 292, 320);
  ctx.shadowColor = "transparent";
  portrait(ctx, input, 268, 0, ink, "#f7f4e7");
  ctx.rotate(-0.2);
  ctx.fillStyle = "#d5bc87b5";
  ctx.fillRect(-62, -170, 176, 45);
  ctx.restore();
  return {ink, family: MONO, style: "bold", maxSize: 71};
}

function twilight(ctx: Context, input: ShareCard) {
  const ink = "#4c2049";
  const sky = ctx.createLinearGradient(0, 0, SIZE, SIZE);
  sky.addColorStop(0, "#fbd4bc");
  sky.addColorStop(.5, "#efc6e7");
  sky.addColorStop(1, "#bda9ef");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, SIZE, SIZE);
  const glow = ctx.createRadialGradient(329, 277, 0, 329, 277, 671);
  glow.addColorStop(0, "#ffe7cc");
  glow.addColorStop(.6, "#ffdfde");
  glow.addColorStop(1, "#ffdfde00");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = ink;
  lettering(ctx, input.name, 58, 95, 526, 287, SERIF, "italic", 224, true);
  spark(ctx, 119, 383, 21, "#fffaf0");
  spark(ctx, 170, 366, 12, "#fffaf0");
  ctx.save();
  ctx.translate(813, 251);
  ctx.shadowColor = "#702a6f35";
  ctx.shadowBlur = 39;
  ctx.shadowOffsetY = 15;
  ctx.fillStyle = "#fff8ef";
  ctx.beginPath();
  ctx.arc(0, 0, 183, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowColor = "transparent";
  portrait(ctx, input, 346, 173, ink, "#ffebda");
  ctx.restore();
  spark(ctx, 968, 386, 53, "#fffdf7");
  spark(ctx, 1009, 325, 16, "#fffdf7");
  return {ink, family: SERIF, style: "normal", maxSize: 81};
}

/** Keep each other character's palette, type and portrait placement stable across posts. */
function profile(ctx: Context, input: ShareCard) {
  let seed = 2166136261;
  for (const char of input.agentId) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
  const hue = seed % 360;
  const night = !!(seed & 512);
  const left = !!(seed & 1024);
  const ink = `hsl(${hue}, 46%, ${night ? 94 : 16}%)`;
  const paper = `hsl(${hue}, 42%, ${night ? 14 : 91}%)`;
  const accent = `hsl(${hue + 115}, 63%, ${night ? 68 : 43}%)`;
  const family = [SANS, SERIF, MONO][(seed >>> 11) % 3]!;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.save();
  ctx.translate(left ? 232 : 848, 238);
  ctx.fillStyle = accent;
  const radius = seed & 8192 ? 151 : 28;
  ctx.beginPath();
  ctx.roundRect(-129, -128, 302, 302, radius);
  ctx.fill();
  portrait(ctx, input, 302, radius, ink, paper);
  ctx.restore();
  const x = left ? 455 : 65;
  ctx.fillStyle = ink;
  lettering(ctx, input.name, x, 78, 556, 262, family, "bold", 170, true);
  ctx.fillStyle = accent;
  ctx.fillRect(x, 365, 129, 12);
  return {ink, family, style: family === SERIF ? "normal" : "bold", maxSize: 76};
}

export async function renderShareCard(input: ShareCard): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot prepare a share image.");
  ctx.imageSmoothingQuality = "high";
  ctx.textAlign = "left";
  const draw = input.agentId === BOB ? notebook : input.agentId === LUNA ? twilight : profile;
  const {ink, family, style, maxSize} = draw(ctx, input);
  ctx.fillStyle = ink;
  const excerpt = shareExcerpt(input.text);
  const size = graphemes(excerpt).length <= 36 ? Math.round(maxSize * 1.65) : maxSize;
  lettering(ctx, excerpt, 65, 470, 950, 433, family, style, size);
  ctx.fillRect(65, 946, 950, 3);
  ctx.font = `bold 27px ${MONO}`;
  ctx.textBaseline = "middle";
  const handle = input.username?.replace(/^@/, "");
  ctx.fillText(handle ? "@" + handle : input.agentId, 65, 997, 520);
  ctx.textAlign = "right";
  ctx.fillText("FICTIONAL AI CHARACTER", 1015, 997);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((image) => image ? resolve(image) : reject(new Error("Could not export the share image.")), "image/png");
  });
}
