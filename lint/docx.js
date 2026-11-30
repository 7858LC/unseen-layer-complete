// Minimal .docx reader: unzip word/document.xml with node:zlib (no dependency)
// and return paragraphs as { text, italic } where `italic` means every
// non-whitespace run in the paragraph is italic (how the app renders seeds).

import { readFileSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

function readZipEntry(buf, name) {
  // End of central directory record: scan backwards for its signature.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file (no end-of-central-directory record)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt zip central directory");
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const entryName = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (entryName === name) {
      const lNameLen = buf.readUInt16LE(localOff + 26);
      const lExtraLen = buf.readUInt16LE(localOff + 28);
      const data = buf.subarray(localOff + 30 + lNameLen + lExtraLen, localOff + 30 + lNameLen + lExtraLen + compSize);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data);
      throw new Error(`unsupported zip compression method ${method}`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${name} not found in archive`);
}

const decode = s => s
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, "&");

export function readDocxParagraphs(path) {
  const xml = readZipEntry(readFileSync(path), "word/document.xml").toString("utf8");
  const paragraphs = [];
  for (const pm of xml.matchAll(/<w:p[ >][\s\S]*?<\/w:p>/g)) {
    let text = "";
    let italicChars = 0, plainChars = 0;
    for (const rm of pm[0].matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)) {
      const run = rm[0];
      const rPr = (run.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [""])[0];
      const italic = /<w:i(?:\s+w:val="(?:1|true|on)")?\s*\/>/.test(rPr);
      let t = "";
      for (const tm of run.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)) {
        t += tm[1] !== undefined ? decode(tm[1]) : tm[0] === "<w:tab/>" ? "\t" : "\n";
      }
      const solid = t.replace(/\s/g, "").length;
      if (italic) italicChars += solid; else plainChars += solid;
      text += t;
    }
    text = text.trim();
    if (text) paragraphs.push({ text, italic: italicChars > 0 && plainChars === 0 });
  }
  return paragraphs;
}
