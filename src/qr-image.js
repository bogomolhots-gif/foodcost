export async function readQrImage(file) {
  if (file.size > 15_000_000) throw new Error('Подойдёт фото до 15 МБ.');
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1500 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    const width = canvas.width = Math.round(image.naturalWidth * scale);
    const height = canvas.height = Math.round(image.naturalHeight * scale);
    if (!width || !height) return null;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0,0,width,height);
    context.drawImage(image, 0, 0, width, height);
    const { default: jsQR } = await import('jsqr');
    return jsQR(context.getImageData(0, 0, width, height).data, width, height, { inversionAttempts: 'dontInvert' })?.data;
  } finally {
    URL.revokeObjectURL(url);
  }
}
