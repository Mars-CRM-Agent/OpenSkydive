// What a Mars model request may carry (Mars_CRM/docs/mars-skydive-billing-contract.md, "Metering and delivery"): text,
// tools and up to eight inline JPEG or PNG images, each at most 1 MiB decoded and 2048 px per side, in a body of at most
// 8 MiB. External image URLs, audio and video are refused there, so they are taken out here, each with a note the
// planner reads; the newest pictures are kept when there are too many.
export const MAX_IMAGES = 8;
export const MAX_IMAGE_BYTES = 1024 * 1024;
export const MAX_SIDE = 2048;
export const MAX_BODY = 8 * 1024 * 1024;
export const NO_PICTURE = "[A picture of the screen is not sent in a Mars task here: plan from the accessibility text. If this step needs to see the screen, say it cannot be done now.]";
const MEDIA = new Set(["image_url", "image", "input_image", "input_audio", "audio", "video", "video_url", "file"]);

/** Width and height of a PNG or JPEG, or null. */
export function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

/** An image part Mars accepts: inline PNG or JPEG data within the limits. */
export function acceptedImage(part) {
  if (part?.type !== "image_url") return false;
  const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/.exec(String(part.image_url?.url ?? ""));
  if (!m) return false;
  const buf = Buffer.from(m[2], "base64");
  const size = imageSize(buf);
  return buf.length <= MAX_IMAGE_BYTES && !!size && size.w <= MAX_SIDE && size.h <= MAX_SIDE;
}

/** The request as Mars takes it; `removed` counts the parts taken out. */
export function forMars(body) {
  const keep = new Set();
  const found = [];
  (body.messages ?? []).forEach((m, mi) => {
    if (Array.isArray(m.content)) m.content.forEach((p, pi) => { if (acceptedImage(p)) found.push(`${mi}:${pi}`); });
  });
  for (const k of found.slice(-MAX_IMAGES)) keep.add(k); // the newest pictures count most
  let removed = 0;
  const build = () => {
    removed = 0;
    return (body.messages ?? []).map((m, mi) => {
      if (!Array.isArray(m.content)) return m;
      const parts = m.content.filter((p, pi) => {
        const ok = !MEDIA.has(p?.type) || keep.has(`${mi}:${pi}`);
        if (!ok) removed++;
        return ok;
      });
      return parts.length === m.content.length ? m : { ...m, content: [...parts, { type: "text", text: NO_PICTURE }] };
    });
  };
  let messages = build();
  // Still too big: drop the oldest kept pictures until the body fits.
  while (keep.size && Buffer.byteLength(JSON.stringify({ ...body, messages })) > MAX_BODY) {
    keep.delete([...keep][0]);
    messages = build();
  }
  return { body: removed ? { ...body, messages } : body, removed };
}
