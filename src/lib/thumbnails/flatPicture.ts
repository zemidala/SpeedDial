import {hasDetail, isFlatImage} from './captureWindow';

const SMALL = 16;

function readPixels(bitmap: ImageBitmap, width: number, height: number): Uint8ClampedArray {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', {willReadFrequently: true})!;
  context.drawImage(bitmap, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
}

export async function isFlatPicture(picture: Blob): Promise<boolean> {
  const bitmap = await createImageBitmap(picture);
  try {
    if (!isFlatImage(readPixels(bitmap, SMALL, SMALL))) return false;
    return !hasDetail(readPixels(bitmap, bitmap.width, bitmap.height));
  } finally {
    bitmap.close();
  }
}
