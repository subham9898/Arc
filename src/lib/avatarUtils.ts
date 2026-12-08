/**
 * Client-side Avatar helper: center-crop resize to 160x160 + deterministic soft pastel tones.
 */

export async function resizeAvatarFileToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (PNG, JPG, or WebP).');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Image is too large. Please pick one under 12 MB.');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode the selected image.'));
      img.onload = () => {
        const size = 160;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Image processing is not supported in this browser.'));
          return;
        }

        // Center-crop square from original image
        const minSide = Math.min(img.width, img.height);
        const sx = Math.max(0, (img.width - minSide) / 2);
        const sy = Math.max(0, (img.height - minSide) / 2);

        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);

        // Try compact WebP first, fall back to JPEG
        const webp = canvas.toDataURL('image/webp', 0.82);
        if (webp.startsWith('data:image/webp')) {
          resolve(webp);
          return;
        }
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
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
