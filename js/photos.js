// Turns whatever the phone's picker hands over into a modest JPEG:
// longest side 2000 px, quality 0.85. Typically 300–700 KB, so 30 frames are
// about 20 MB — comfortably inside any phone's quota.

const MAX_SIDE = 2000;
const QUALITY = 0.85;

export class UnsupportedImageError extends Error {}

/**
 * @param {File|Blob} file
 * @returns {Promise<{blob: Blob, width: number, height: number}>}
 */
export async function prepareImage(file) {
  const source = await decode(file);
  const { width, height } = scaled(source.width, source.height);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new UnsupportedImageError("No 2D canvas context");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  if (typeof source.close === "function") source.close();

  const blob = await toBlob(canvas);
  if (!blob) throw new UnsupportedImageError("Canvas could not be encoded");
  return { blob, width, height };
}

function scaled(w, h) {
  const longest = Math.max(w, h);
  if (!longest) throw new UnsupportedImageError("Image has no size");
  const ratio = longest > MAX_SIDE ? MAX_SIDE / longest : 1;
  return { width: Math.max(1, Math.round(w * ratio)), height: Math.max(1, Math.round(h * ratio)) };
}

async function decode(file) {
  // createImageBitmap applies the EXIF rotation, so a portrait photo from the
  // camera stays upright. Safari didn't support the option until 17, hence the
  // <img> fallback (which browsers auto-orient anyway).
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      /* fall through to the <img> path */
    }
  }
  return decodeWithImgElement(file);
}

function decodeWithImgElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      // HEIC straight from the filesystem lands here on some Androids.
      reject(new UnsupportedImageError("The browser could not decode this image"));
    };
    img.src = url;
  });
}

function toBlob(canvas) {
  return new Promise((resolve) => {
    if (canvas.toBlob) canvas.toBlob((b) => resolve(b), "image/jpeg", QUALITY);
    else resolve(dataUrlToBlob(canvas.toDataURL("image/jpeg", QUALITY)));
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, base64] = dataUrl.split(",");
  const bytes = atob(base64);
  const buffer = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) buffer[i] = bytes.charCodeAt(i);
  return new Blob([buffer], { type: header.match(/:(.*?);/)[1] });
}
