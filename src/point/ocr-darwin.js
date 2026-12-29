// Words on the look's picture for the screen board (snap.js), with Apple Vision in the service's resident osascript
// worker (src/osa/pool.js): each recognized line with a box per word (a run of letters or digits) or per Chinese
// character, in picture pixels, top-left origin. On device; nothing leaves the Mac. Runs while the planner thinks.
import { jxa } from "../osa/pool.js";

const VISION = `ObjC.import('Vision'); ObjC.import('Foundation');
function run(argv) {
  const req = $.VNRecognizeTextRequest.alloc.init;
  req.recognitionLevel = 0;
  req.recognitionLanguages = $(["zh-Hans", "zh-Hant", "en-US"]);
  req.usesLanguageCorrection = true;
  const h = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(argv[0]), $({}));
  h.performRequestsError($([req]), null);
  const res = req.results, W = Number(argv[1]), H = Number(argv[2]), out = [];
  const px = (b) => [Math.round(b.origin.x * W), Math.round((1 - b.origin.y - b.size.height) * H), Math.round(b.size.width * W), Math.round(b.size.height * H)];
  for (let i = 0; i < res.count; i++) {
    const cand = res.objectAtIndex(i).topCandidates(1).firstObject;
    const s = ObjC.unwrap(cand.string), tokens = [];
    const re = /[\\u3400-\\u9fff]|[^\\s\\u3400-\\u9fff]+/g; let m;
    while ((m = re.exec(s))) {
      const r = cand.boundingBoxForRangeError($.NSMakeRange(m.index, m[0].length), null);
      if (r && !r.isNil()) tokens.push([m[0], ...px(r.boundingBox)]);
    }
    if (tokens.length) out.push({ text: s, tokens });
  }
  return JSON.stringify(out);
}`;

/** [{text, tokens: [[text, x, y, w, h], ...]}] for the PNG at `file` (width x height pixels). */
export async function ocrDarwin(file, width, height) {
  return JSON.parse(await jxa(VISION, [file, String(width), String(height)], { timeout: 15000 }));
}
