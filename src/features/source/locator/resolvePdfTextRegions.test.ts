import { describe, expect, it } from "vitest";
import { resolvePdfTextRegions } from "./resolvePdfTextRegions";

const firstRegion = { x: 0.1, y: 0.2, width: 0.18, height: 0.04 };
const secondRegion = { x: 0.28, y: 0.2, width: 0.2, height: 0.04 };

describe("resolvePdfTextRegions", () => {
  it("能够把跨越多个 PDF 文字项的原文映射为区域", () => {
    const regions = resolvePdfTextRegions("Artificial intelligence", [
      { text: "Artificial ", region: firstRegion },
      { text: "intelligence", region: secondRegion },
      { text: " changes education", region: { x: 0.48, y: 0.2, width: 0.3, height: 0.04 } },
    ]);

    expect(regions).toEqual([firstRegion, secondRegion]);
  });

  it("匹配时将换行和连续空白视为一个空格", () => {
    const regions = resolvePdfTextRegions("Supervised learning", [
      { text: "Supervised\n", region: firstRegion },
      { text: "   learning", region: secondRegion },
    ]);

    expect(regions).toEqual([firstRegion, secondRegion]);
  });

  it("找不到原文时返回空区域以触发页级降级", () => {
    const regions = resolvePdfTextRegions("Missing source", [
      { text: "Different text", region: firstRegion },
    ]);

    expect(regions).toEqual([]);
  });

  it("同一页存在重复原文时使用字符位置选择最近的区域", () => {
    const laterRegion = { x: 0.1, y: 0.7, width: 0.35, height: 0.04 };
    const regions = resolvePdfTextRegions(
      "Repeated source",
      [
        { text: "Repeated source. Other text. ", region: firstRegion },
        { text: "Repeated source", region: laterRegion },
      ],
      29,
    );

    expect(regions).toEqual([laterRegion]);
  });
});
