/**
 * Client-side Avatar helper: center-crop resize to 160x160 + deterministic soft pastel tones.
 */

const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'svg',
  'avif',
  'heic',
  'heif',
]);

function drawSquareToDataUrl(
  source: CanvasImageSource,
  width: number,
  height: number
): string {
  const size = 160;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing is not supported in this browser.');
  }

  const safeW = width > 0 ? width : size;
  const safeH = height > 0 ? height : size;
  const minSide = Math.min(safeW, safeH);
  const sx = Math.max(0, (safeW - minSide) / 2);
  const sy = Math.max(0, (safeH - minSide) / 2);

  // Fill soft neutral background for transparent PNGs/WebPs
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(source, sx, sy, minSide, minSide, 0, 0, size, size);

  const webp = canvas.toDataURL('image/webp', 0.82);
  if (webp.startsWith('data:image/webp')) {
    return webp;
  }
  return canvas.toDataURL('image/jpeg', 0.82);
}

function loadImageFromUrl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image element failed to decode.'));
    img.src = src;
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });
}

export async function resizeAvatarFileToDataUrl(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const isImageType = file.type.startsWith('image/') || IMAGE_EXTENSIONS.has(ext);
  if (!isImageType) {
    throw new Error('Please choose an image file (JPG, PNG, or WebP).');
  }

  if (file.size > 20 * 1024 * 1024) {
    throw new Error('Image is too large. Please pick one under 20 MB.');
  }

  const isHeic =
    file.type.includes('heic') ||
    file.type.includes('heif') ||
    ext === 'heic' ||
    ext === 'heif';

  // 1. Try createImageBitmap first (fastest, handles large photos & EXIF orientation)
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        return drawSquareToDataUrl(bitmap, bitmap.width, bitmap.height);
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to object URL / FileReader
    }
  }

  // 2. Try Blob Object URL with <img>
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageFromUrl(objectUrl);
      return drawSquareToDataUrl(
        img,
        img.naturalWidth || img.width,
        img.naturalHeight || img.height
      );
    } catch {
      // Fall through to FileReader data URL
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  // 3. Final fallback: FileReader data URL with <img>
  try {
    const dataUrl = await readAsDataUrl(file);
    const img = await loadImageFromUrl(dataUrl);
    return drawSquareToDataUrl(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height
    );
  } catch {
    if (isHeic) {
      throw new Error(
        'HEIC/HEIF photos are not supported by this browser. Please convert or pick a JPG/PNG image.'
      );
    }
    throw new Error(
      'Could not decode this image file. Try a standard JPG, PNG, or WebP photo.'
    );
  }
}

const PASTEL_TONES = [
  { bg: 'bg-[#E8EFFD]', text: 'text-[#2358D8]' },
  { bg: 'bg-[#FCE7F3]', text: 'text-[#BE185D]' },
  { bg: 'bg-[#DCFCE7]', text: 'text-[#15803D]' },
  { bg: 'bg-[#FEF3C7]', text: 'text-[#B45309]' },
  { bg: 'bg-[#EDE9FE]', text: 'text-[#6D28D9]' },
  { bg: 'bg-[#CFFAFE]', text: 'text-[#0E7490]' },
];

export function getAvatarTone(seed: string): { bg: string; text: string } {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return PASTEL_TONES[Math.abs(hash) % PASTEL_TONES.length];
}
