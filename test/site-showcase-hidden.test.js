import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../site/showcase.js", import.meta.url), "utf8");

// A scene video as the script sees it: a src attribute, a network state, a buffered range and a duration.
function video(src, { networkState = 2, bufferedTo = 0, duration = 20 } = {}) {
  const attrs = { src };
  const v = {
    attrs, dataset: {}, preload: "none", currentTime: 7.5, duration, networkState, played: 0, paused: 0, loads: 0, onMeta: null,
    buffered: { length: bufferedTo > 0 ? 1 : 0, end: () => bufferedTo },
    getAttribute: (k) => attrs[k] ?? null,
    setAttribute: (k, val) => { attrs[k] = val; },
    removeAttribute: (k) => { delete attrs[k]; },
    load() { this.loads += 1; },
    play() { this.played += 1; return Promise.resolve(); },
    pause() { this.paused += 1; },
    addEventListener(type, fn) { if (type === "loadedmetadata") this.onMeta = fn; },
  };
  return v;
}

function page(videos) {
  const listeners = {};
  let observe;
  const document = {
    hidden: false,
    querySelectorAll: (sel) => (sel === "video.scene-video" ? videos : []),
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  class IntersectionObserver { constructor(cb) { observe = cb; } observe() {} }
  const window = { IntersectionObserver };
  vm.runInNewContext(SOURCE, { document, window, IntersectionObserver, matchMedia: () => ({ matches: false }), navigator: {}, getSelection: () => null, setTimeout, Number, String, Set, Promise });
  return {
    see: (v, isIntersecting) => observe([{ target: v, isIntersecting }]),
    hide: () => { document.hidden = true; listeners.visibilitychange(); },
    show: () => { document.hidden = false; listeners.visibilitychange(); },
  };
}

test("a hidden tab stops a video that is still downloading and resumes it at the same time", () => {
  const streaming = video("/assets/demo/demo-notes-pelican.mp4", { bufferedTo: 4 });
  const p = page([streaming]);
  p.see(streaming, true);
  p.hide();
  assert.equal(streaming.getAttribute("src"), null, "the download is released");
  assert.equal(streaming.loads, 1);
  p.show();
  assert.equal(streaming.getAttribute("src"), "/assets/demo/demo-notes-pelican.mp4");
  streaming.currentTime = 0;
  streaming.onMeta();
  assert.equal(streaming.currentTime, 7.5, "it picks up where it was");
  assert.equal(streaming.played, 2, "the on-screen scene plays again");
});

test("a fully loaded, idle or off-screen video keeps its source", () => {
  const done = video("/a.mp4", { bufferedTo: 20 });
  const idle = video("/b.mp4", { networkState: 1 });
  const never = video("/c.mp4", { networkState: 0 });
  const p = page([done, idle, never]);
  p.see(done, true);
  p.hide();
  assert.deepEqual([done, idle, never].map((v) => v.getAttribute("src")), ["/a.mp4", "/b.mp4", "/c.mp4"]);
  assert.ok([done, idle, never].every((v) => v.paused >= 1), "every video pauses while hidden");
  p.show();
  assert.equal(done.played, 2);
  assert.equal(idle.played, 0, "an off-screen scene stays paused");
});
