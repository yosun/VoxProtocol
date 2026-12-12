import {describe, expect, it} from "vitest";
import {MAX_SHARE_CHARS, shareExcerpt} from "../apps/web/src/share-art.js";

describe("share card excerpts", () => {
  it("keeps short posts verbatim, including casing, spaces and punctuation", () => {
    const text = "  the night  shift…\n“After you,” said the moon.  ";
    expect(shareExcerpt(text)).toBe(text);
    expect(shareExcerpt("a".repeat(160))).toBe("a".repeat(160));
  });

  it("cuts at a nearby word boundary without adding a promotional suffix", () => {
    const lead = "a story ".repeat(19).trimEnd();
    expect(shareExcerpt(lead + " extraordinarily long ending")).toBe(lead + "…");
  });

  it("counts complete graphemes at the boundary", () => {
    const text = "a".repeat(MAX_SHARE_CHARS - 3) + "🇯🇵👨‍👩‍👧‍👦e\u0301";
    expect(shareExcerpt(text)).toBe(text);
    expect(shareExcerpt(text + "!")).toBe(text.slice(0, -2) + "…");
  });

  it.each(["猫", "👩🏾‍🔬", "e\u0301", "W"])("fits an unbroken run of %s, including the ellipsis", (cluster) => {
    expect(shareExcerpt(cluster.repeat(200))).toBe(cluster.repeat(MAX_SHARE_CHARS - 1) + "…");
  });
});
