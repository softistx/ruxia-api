// Temporary, until softistx/ai#220: unpdf stands in for the SDK's missing PDF
// text extractor.
import { getDocumentProxy } from "unpdf";
import {
  FILE_MAX_BYTES,
  MAX_PDF_PAGES,
  PDF_TEXT_TIMEOUT_MS,
  TEXT_LIMIT,
} from "./attachments.rules";

// Why a PDF gave no text: nothing to read in it (a scan), past the caps (bytes
// or pages), or not readable (damaged, encrypted, too slow). A refusal that
// ran out of time is `transient`: another try, on a quieter machine, may read it.
export type PdfRefusal = "no-text" | "too-large" | "unreadable";

export type PdfText =
  | { ok: true; text: string; truncated: boolean; pages: number }
  | { ok: false; reason: PdfRefusal; transient?: true };

type Item = { str?: string; hasEOL?: boolean };

// The text of a PDF's bytes, in memory and bounded: at most `FILE_MAX_BYTES`
// bytes and `MAX_PDF_PAGES` pages, stopped once `TEXT_LIMIT` characters are
// read (`truncated`), and abandoned after `PDF_TEXT_TIMEOUT_MS` (`within`). The parser
// (unpdf's serverless pdf.js build) runs no script, loads no font or other
// file and opens no connection: it only reads the bytes it is given.
export async function pdfText(
  bytes: Uint8Array,
  options: { timeoutMs?: number } = {},
): Promise<PdfText> {
  if (bytes.byteLength > FILE_MAX_BYTES) {
    return { ok: false, reason: "too-large" };
  }
  const ms = options.timeoutMs ?? PDF_TEXT_TIMEOUT_MS;
  const deadline = Date.now() + ms;
  return within(read(bytes, deadline), ms);
}

// `work`'s answer, or `unreadable` once `ms` have passed. It stops waiting for
// a read that stalls; the parser runs on this thread, so the caps above are
// what bound its CPU.
const slow = {
  ok: false,
  reason: "unreadable",
  transient: true,
} as const satisfies PdfText;

export async function within(
  work: Promise<PdfText>,
  ms: number,
): Promise<PdfText> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<PdfText>((resolve) => {
    timer = setTimeout(() => resolve(slow), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

async function read(bytes: Uint8Array, deadline: number): Promise<PdfText> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    // pdf.js may keep and transfer the buffer: it gets a copy.
    pdf = await getDocumentProxy(new Uint8Array(bytes), {
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0,
      // Not in unpdf's typings: no Type 4 function is compiled with `new Function`.
      ...({ isEvalSupported: false } as object),
    });
    if (pdf.numPages > MAX_PDF_PAGES) {
      return { ok: false, reason: "too-large" };
    }
    let text = "";
    for (let at = 1; at <= pdf.numPages && text.length <= TEXT_LIMIT; at += 1) {
      if (Date.now() > deadline) return slow;
      const page = await pdf.getPage(at);
      const content = await page.getTextContent();
      for (const item of content.items as Item[]) {
        text += (item.str ?? "") + (item.hasEOL ? "\n" : "");
      }
      text += "\n";
    }
    const trimmed = text.replace(/[ \t]+\n/g, "\n").trim();
    if (trimmed === "") return { ok: false, reason: "no-text" };
    const truncated = trimmed.length > TEXT_LIMIT;
    return {
      ok: true,
      text: truncated ? trimmed.slice(0, TEXT_LIMIT) : trimmed,
      truncated,
      pages: pdf.numPages,
    };
  } catch {
    return { ok: false, reason: "unreadable" };
  } finally {
    await pdf?.loadingTask.destroy().catch(() => undefined);
  }
}
