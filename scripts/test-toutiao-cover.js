"use strict";

const assert = require("assert");
const {
  TT_COVER_MIN_WIDTH,
  TT_COVER_MIN_HEIGHT,
  meetsToutiaoCoverMinSize,
  scaleToMeetMinimum,
  parseResolutionPair,
  isToutiaoLowResCoverHint,
  pageTextSuggestsLowToutiaoCover,
} = require("../src/shared/toutiaoCover.js");

const pair = parseResolutionPair("当前封面分辨率为 480*854");
assert.deepStrictEqual(pair, { width: 480, height: 854 });
assert.deepStrictEqual(parseResolutionPair("480×854"), {
  width: 480,
  height: 854,
});
assert.deepStrictEqual(pair, { width: 480, height: 854 });

assert.strictEqual(meetsToutiaoCoverMinSize(618, 1000), true);
assert.strictEqual(meetsToutiaoCoverMinSize(480, 854), false);

const scaled = scaleToMeetMinimum(480, 854);
assert.ok(scaled.width >= TT_COVER_MIN_WIDTH);
assert.ok(scaled.height >= TT_COVER_MIN_HEIGHT);

assert.strictEqual(
  isToutiaoLowResCoverHint("上传更清晰的封面，建议分辨率不低于 618*1000"),
  true
);
assert.strictEqual(
  pageTextSuggestsLowToutiaoCover(
    "当前封面分辨率为 480*854，建议不低于 618*1000"
  ),
  true
);

const { toutiaoCoverTarget } = require("../src/shared/toutiaoCover.js");
for (const text of [
  "封面建议分辨率不低于 618×1000，≤20M",
  "当前封面分辨率为1920×1080，竖版建议不低于618×1000",
  "视频分辨率480*854 替换封面",
  "当前封面分辨率为1280×720",
  "清晰的封面有利于推荐，建议 >= 1920*1080",
])
  assert.equal(isToutiaoLowResCoverHint(text), false, text);
for (const text of [
  "当前封面分辨率为640×360，建议不低于1280×720",
  "当前封面分辨率为：480×270，建议 >= 1920*1080",
  "封面分辨率不足",
  "当前封面分辨率为 480×854",
])
  assert.equal(isToutiaoLowResCoverHint(text), true, text);
assert.deepEqual(toutiaoCoverTarget(640, 360), { width: 1920, height: 1080 });
assert.deepEqual(toutiaoCoverTarget(360, 640), { width: 1080, height: 1920 });

console.log("test-toutiao-cover: ok");
