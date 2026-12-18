import { describe, expect, it } from "bun:test";
import { escapeHtml } from "../src/utils/html-escape.ts";

describe("escapeHtml", () => {
  it("escapes an img onerror payload in a token symbol", () => {
    expect(escapeHtml("<img src=x onerror=alert(1)>")).toBe("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("escapes ampersands", () => {
    expect(escapeHtml("A&B")).toBe("A&amp;B");
  });

  it("leaves a plain symbol unchanged", () => {
    expect(escapeHtml("UUSD")).toBe("UUSD");
  });
});
