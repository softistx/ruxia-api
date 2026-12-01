import { describe, expect, test } from "bun:test";
import { makePdf } from "~/pdf";
import { pdfText, within } from "./attachments.pdf";
import { FILE_MAX_BYTES, MAX_PDF_PAGES, TEXT_LIMIT } from "./attachments.rules";

describe("pdfText", () => {
  test("reads the text of every page", async () => {
    const result = await pdfText(makePdf(["Hello page one", "Second page"]));
    expect(result).toMatchObject({ ok: true, pages: 2, truncated: false });
    if (result.ok) {
      expect(result.text).toContain("Hello page one");
      expect(result.text).toContain("Second page");
    }
  });

  test("a PDF with no text layer has no-text", async () => {
    expect(await pdfText(makePdf(["", ""]))).toEqual({
      ok: false,
      reason: "no-text",
    });
  });

  test("bytes that are not a PDF are unreadable", async () => {
    expect(await pdfText(new TextEncoder().encode("%PDF-1.4 nope"))).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });

  test("past the byte cap or the page cap is too-large", async () => {
    expect(await pdfText(new Uint8Array(FILE_MAX_BYTES + 1))).toEqual({
      ok: false,
      reason: "too-large",
    });
    const many = makePdf(Array.from({ length: MAX_PDF_PAGES + 1 }, () => "x"));
    expect(await pdfText(many)).toEqual({ ok: false, reason: "too-large" });
  });

  test("the text is cut at the character limit", async () => {
    const result = await pdfText(
      makePdf(
        Array.from({ length: MAX_PDF_PAGES }, () =>
          `${"word ".repeat(16)}\n`.repeat(60),
        ),
      ),
    );
    expect(result).toMatchObject({ ok: true, truncated: true });
    if (result.ok) expect(result.text.length).toBe(TEXT_LIMIT);
  });

  test("a read that stalls past the timeout is unreadable and transient", async () => {
    expect(await within(new Promise(() => undefined), 5)).toEqual({
      ok: false,
      reason: "unreadable",
      transient: true,
    });
  });

  test("a damaged file is unreadable for good, not transient", async () => {
    expect(await pdfText(new Uint8Array([1, 2, 3]))).toEqual({
      ok: false,
      reason: "unreadable",
    });
  });
});
