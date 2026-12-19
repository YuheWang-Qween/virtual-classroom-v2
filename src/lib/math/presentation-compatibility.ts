import {
  indexZipArchive, inflateZipEntry, parseRelationships, relationshipsPartFor, resolvePartPath, writeZipIncrementalSync,
  type Relationship, type ZipArchiveLimits,
} from "ooxml-core/opc";
import { isAlternateContentChoiceXmlSupported, toStrictNamespaceUri } from "ooxml-core/pptx";
import { buildXml, children, decodeXmlPartText, elements, first, NS, parseXml } from "ooxml-core/xml";

const SHAPES = new Set(["sp", "pic", "cxnSp", "graphicFrame", "grpSp", "contentPart"]);
const STRICT_P = toStrictNamespaceUri(NS.p);

/** Resolve presentation-level shape choices in their original paint order. */
export async function resolvePresentationFrames(buffer: ArrayBuffer, limits: ZipArchiveLimits): Promise<ArrayBuffer> {
  const archive = indexZipArchive(new Uint8Array(buffer), limits);
  if (!archive) return buffer;
  const updates = new Map<string, string>();
  const bitmapChecks = new Map<string, boolean>();
  const savedPicture = async (pic: Element, part: string, rels: ReadonlyMap<string, Relationship>): Promise<boolean> => {
    if (pic.localName !== "pic" || (pic.namespaceURI !== NS.p && pic.namespaceURI !== STRICT_P)) return false;
    const strict = pic.namespaceURI === STRICT_P;
    const blip = first(first(pic, "blipFill", pic.namespaceURI), "blip", strict ? toStrictNamespaceUri(NS.a) : NS.a);
    const rel = rels.get(blip?.getAttributeNS(strict ? toStrictNamespaceUri(NS.r) : NS.r, "embed") || "");
    if (!rel || rel.mode !== "Internal" || !rel.type.endsWith("/image")) return false;
    const path = resolvePartPath(part, rel.target);
    if (!bitmapChecks.has(path)) {
      const entry = archive.entries.get(path);
      if (!entry || !/\.(png|jpe?g)$/iu.test(path)) return false;
      const bytes = inflateZipEntry(entry, { limits });
      const png = [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
      const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      let usable = (png && bytes.length >= 45) || (jpeg && bytes.length >= 4);
      if (usable && typeof createImageBitmap === "function") {
        // Decode a thumbnail before discarding the editable branch in favour of this image.
        const image = new Blob([Uint8Array.from(bytes)], { type: png ? "image/png" : "image/jpeg" });
        const bitmap = await createImageBitmap(image, { resizeWidth: 1, resizeHeight: 1 }).catch(() => undefined);
        usable = Boolean(bitmap);
        bitmap?.close();
      }
      bitmapChecks.set(path, usable);
    }
    return bitmapChecks.get(path) === true;
  };
  for (const [path, entry] of archive.entries) {
    if (!/^ppt\/(?:slides|slideLayouts|slideMasters)\/[^/]+\.xml$/iu.test(path)) continue;
    const xml = decodeXmlPartText(inflateZipEntry(entry, { limits }));
    if (!xml.includes("AlternateContent")) continue;
    const doc = parseXml(xml);
    let changed = false;
    let rels: Map<string, Relationship> | undefined;
    // Inner groups must be resolved before their enclosing branch is moved.
    for (const alternate of Array.from(doc.getElementsByTagNameNS(NS.mc, "AlternateContent")).reverse()) {
      const parent = alternate.parentElement;
      if (parent?.localName !== "grpSp" && parent?.localName !== "spTree") continue;
      const fallback = first(alternate, "Fallback", NS.mc);
      const choice = children(alternate, "Choice", NS.mc).find((candidate) =>
        isAlternateContentChoiceXmlSupported(candidate.getAttribute("Requires") ?? "", buildXml(candidate)));
      let branch = choice ?? fallback;
      if (!branch) continue;
      // Office may save its own static appearance for an editable equation, diagram or WordArt.
      const pictures = fallback ? elements(fallback) : [];
      if (choice && fallback && pictures.length && pictures.every((pic) => pic.localName === "pic")
        && ["oMath", "oMathPara", "graphicFrame", "prstTxWarp"].some((tag) => choice.getElementsByTagNameNS("*", tag).length)) {
        if (!rels) {
          const relPart = archive.entries.get(relationshipsPartFor(path));
          rels = parseRelationships(relPart ? decodeXmlPartText(inflateZipEntry(relPart, { limits })) : undefined);
        }
        let complete = true;
        for (const pic of pictures) {
          if (!await savedPicture(pic, path, rels)) { complete = false; break; }
        }
        if (complete) branch = fallback;
      }
      const shapes = elements(branch);
      if (!shapes.length || !shapes.every((shape) => SHAPES.has(shape.localName))) continue;
      for (const shape of shapes) parent.insertBefore(shape, alternate);
      parent.removeChild(alternate);
      changed = true;
    }
    if (changed) updates.set(path, buildXml(doc));
  }
  return updates.size ? Uint8Array.from(writeZipIncrementalSync(archive, updates)).buffer : buffer;
}
