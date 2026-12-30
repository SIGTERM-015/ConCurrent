// The sizes in which the skies of a nightly are kept, each as it is drawn. src/styles.css says which one goes where. A sky is 12
// times as wide as it is high: 92 high, or 140 from 800 of width on. A phone only shows the part around the moon.
const part = (high, scale, left = 0, wide = 12 * high) => ({ high, scale, left, wide });
/** By the end of the name of the file. `scale` is how many pixels there are for each one of the page. */
export const SHARP = {
  // Windows up to 480 wide.
  phone: part(92, 3, 505, 480),
  // A phone on its side: from 800 to 960.
  side: part(140, 3, 517, 960),
  // The rest, by how dense the screen is. 92 high they have half as many again.
  '1x': part(140, 1),
  // The docs site draws this one 92 high, on every screen: apps/docs/src/components/Sky.astro.
  '2x': part(140, 2),
};
/** For a picture without an edge in it, where more pixels show nothing more. */
export const SOFT = { ...SHARP, phone: part(92, 2, 505, 480), side: part(140, 1.5, 517, 960), '2x': part(140, 1.5) };

/** Runs in the page: a part of a picture as WebP, which keeps what is transparent. */
export async function cut([url, { high, scale, left, wide }, quality]) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: wide * scale, height: high * scale });
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, -left * scale, 0, 12 * high * scale, high * scale);
  return canvas.toDataURL('image/webp', quality).split(',')[1];
}
