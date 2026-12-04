import "server-only";

/**
 * Gemini'ye gönderilmeden önce fotoğrafı hazırlar:
 * - En uzun kenar en fazla MAX_DIM piksel (analiz kalitesi için yeterli; görsel belirteç sayısı piksele değil
 *   `mediaResolution` ayarına bağlıdır, küçültme yükleme süresini ve bellek kullanımını azaltır).
 * - EXIF (konum, cihaz, tarih), XMP, IPTC ve yorumlar silinir; yön bilgisi önce piksele uygulanır.
 * İstemci de aynı işlemi tarayıcıda yapar (src/lib/image.ts); bu katman eski ya da yerel istemcilere karşı güvencedir.
 */
export const MAX_DIM = 1280;
const JPEG_QUALITY = 85;

export interface PreparedImage {
  data: string; // base64
  mimeType: "image/jpeg" | "image/png" | "image/webp";
  /** Hangi yolla hazırlandı (yalnızca ölçüm için). */
  via: "sharp" | "strip";
}

type SharpFn = (input: Buffer, opts?: { failOn?: string; limitInputPixels?: number }) => {
  rotate(): ReturnType<SharpFn>;
  resize(o: { width: number; height: number; fit: "inside"; withoutEnlargement: boolean }): ReturnType<SharpFn>;
  jpeg(o: { quality: number }): ReturnType<SharpFn>;
  toBuffer(): Promise<Buffer>;
};

let sharpLoader: Promise<SharpFn | null> | null = null;
function loadSharp(): Promise<SharpFn | null> {
  sharpLoader ??= import("sharp").then((m) => (m.default ?? m) as unknown as SharpFn).catch(() => null);
  return sharpLoader;
}

export async function prepareImage(input: { data: string; mimeType: PreparedImage["mimeType"] }, maxDim = MAX_DIM): Promise<PreparedImage> {
  const buf = Buffer.from(input.data, "base64");
  const sharp = await loadSharp();
  if (sharp) {
    try {
      // sharp çıktıya varsayılan olarak hiçbir meta veri yazmaz; rotate() EXIF yönünü piksele uygular.
      const out = await sharp(buf, { failOn: "none", limitInputPixels: 50_000_000 })
        .rotate()
        .resize({ width: maxDim, height: maxDim, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: JPEG_QUALITY })
        .toBuffer();
      return { data: out.toString("base64"), mimeType: "image/jpeg", via: "sharp" };
    } catch {
      // Çözülemedi (alışılmadık ya da kusurlu dosya): yeniden kodlamadan meta veri silmeyi dene.
    }
  }
  // sharp yüklenemezse (ör. platform ikilisi yoksa) ya da dosyayı çözemezse: yeniden kodlamadan meta veriyi sil.
  if (input.mimeType === "image/jpeg") return { data: stripJpegMetadata(buf).toString("base64"), mimeType: "image/jpeg", via: "strip" };
  if (input.mimeType === "image/png") return { data: stripPngMetadata(buf).toString("base64"), mimeType: "image/png", via: "strip" };
  // WebP için yedek temizleyici yok: meta verisi silinemeyen görsel gönderilmez.
  throw new Error("image_decode_failed");
}

/** JPEG'den APP1 (EXIF/XMP), APP13 (IPTC) ve COM bölümlerini çıkarır. Bozuk dosyada girdiyi aynen döndürmez, hata atar. */
export function stripJpegMetadata(buf: Buffer): Buffer {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error("image_decode_failed");
  const parts: Buffer[] = [buf.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) throw new Error("image_decode_failed");
    const marker = buf[i + 1];
    if (marker === 0xda) {
      // Tarama başladı: görüntü verisi EOI (FF D9) işaretinde biter; sonrasına eklenmiş her şey (ör. ikinci bir
      // dosya ve onun EXIF'i) atılır. Sıkıştırılmış veride FF baytı FF00/RSTn olarak kaçışlandığından ilk FFD9 EOI'dir.
      let end = buf.length;
      for (let j = i + 2; j + 1 < buf.length; j++) {
        if (buf[j] === 0xff && buf[j + 1] === 0xd9) {
          end = j + 2;
          break;
        }
      }
      parts.push(buf.subarray(i, end));
      return Buffer.concat(parts);
    }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) throw new Error("image_decode_failed");
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) parts.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  throw new Error("image_decode_failed");
}

/** PNG'den eXIf ve metin (tEXt/iTXt/zTXt) parçalarını çıkarır. */
export function stripPngMetadata(buf: Buffer): Buffer {
  const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIG)) throw new Error("image_decode_failed");
  const parts: Buffer[] = [SIG];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString("latin1", i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) throw new Error("image_decode_failed");
    if (!["eXIf", "tEXt", "iTXt", "zTXt", "tIME"].includes(type)) parts.push(buf.subarray(i, end));
    i = end;
    if (type === "IEND") return Buffer.concat(parts);
  }
  throw new Error("image_decode_failed");
}
