import { unzipSync } from 'fflate';
import { htmlToReadableText } from './text';

export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_DECOMPRESSED_XML_BYTES = 20 * 1024 * 1024;
export const DEFAULT_READ_FILE_CHARS = 30_000;
export const MAX_READ_FILE_CHARS = 50_000;

export type SupportedFileFormat = 'pdf' | 'pptx' | 'docx' | 'html' | 'text';

export interface ExtractFileRequest {
  downloadUrl: string;
  credentials: 'omit' | 'include';
  contentType: string | null;
  filename: string;
  maxBytes?: number;
  offset?: number;
  maxChars?: number;
}

export type ExtractFileResult =
  | {
      ok: true;
      format: SupportedFileFormat;
      text: string;
      totalChars: number;
      offset: number;
      nextOffset: number | null;
      truncated: boolean;
      pageCount: number | null;
    }
  | { ok: false; error: string };

export interface ExtractFileDeps {
  fetch?: typeof globalThis.fetch;
  extractPdf?: (bytes: Uint8Array) => Promise<{ text: string; pageCount: number }>;
}

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.tsv',
  '.json',
  '.xml',
  '.yaml',
  '.yml',
  '.py',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.java',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cs',
  '.go',
  '.rs',
  '.rb',
  '.php',
  '.r',
  '.sql',
  '.sh',
  '.tex',
  '.css',
  '.log',
]);

function fileExtension(filename: string): string {
  const clean = filename.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  return dot >= 0 ? clean.slice(dot) : '';
}

export function detectFileFormat(
  contentType: string | null | undefined,
  filename: string,
): SupportedFileFormat | null {
  const mime = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
  const ext = fileExtension(filename);

  if (mime === 'application/pdf' || ext === '.pdf') return 'pdf';
  if (
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    ext === '.pptx'
  ) {
    return 'pptx';
  }
  if (
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    ext === '.docx'
  ) {
    return 'docx';
  }
  if (mime === 'text/html' || ext === '.html' || ext === '.htm') return 'html';
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/javascript' ||
    TEXT_EXTENSIONS.has(ext)
  ) {
    return 'text';
  }
  return null;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

export function extractPlainText(bytes: Uint8Array, isHtml: boolean): string {
  const raw = utf8Decoder.decode(bytes);
  if (isHtml) {
    return htmlToReadableText(raw, Number.MAX_SAFE_INTEGER).text;
  }
  return raw.replace(/\r\n?/g, '\n').trim();
}

function unzipXmlFiltered(
  bytes: Uint8Array,
  matchPath: (name: string) => boolean,
): Record<string, Uint8Array> {
  let totalUncompressed = 0;
  let entryCount = 0;
  return unzipSync(bytes, {
    filter: (file) => {
      if (!matchPath(file.name)) return false;
      entryCount += 1;
      if (entryCount > 2000) throw new Error('Archive has too many XML entries.');
      totalUncompressed += file.originalSize;
      if (totalUncompressed > MAX_DECOMPRESSED_XML_BYTES) {
        throw new Error('Archive XML exceeds safety size limit.');
      }
      return true;
    },
  });
}

function parseXml(bytes: Uint8Array): Document {
  const xml = utf8Decoder.decode(bytes);
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Invalid XML inside office document.');
  }
  return doc;
}

function extractElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const out: Element[] = [];
  const all = root.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    const el = all[i]!;
    if (el.localName === localName || el.tagName.endsWith(`:${localName}`)) {
      out.push(el);
    }
  }
  return out;
}

function extractDrawingText(xmlBytes: Uint8Array): string {
  const doc = parseXml(xmlBytes);
  const paragraphs = extractElementsByLocalName(doc, 'p');
  const lines: string[] = [];
  for (const p of paragraphs) {
    const textNodes = extractElementsByLocalName(p, 't');
    const line = textNodes
      .map((node) => node.textContent ?? '')
      .join('')
      .trim();
    if (line) lines.push(line);
  }
  return lines.join('\n');
}

const SLIDE_RE = /^ppt\/slides\/slide(\d+)\.xml$/;
const NOTES_RE = /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/;

export function extractPptxText(bytes: Uint8Array): string {
  const files = unzipXmlFiltered(bytes, (name) => SLIDE_RE.test(name) || NOTES_RE.test(name));
  const slideNums = Object.keys(files)
    .map((name) => SLIDE_RE.exec(name)?.[1])
    .filter((n): n is string => n !== undefined)
    .map((n) => Number.parseInt(n, 10))
    .sort((a, b) => a - b);

  const sections: string[] = [];
  for (const num of slideNums) {
    const slideBytes = files[`ppt/slides/slide${num}.xml`];
    if (!slideBytes) continue;
    const body = extractDrawingText(slideBytes);
    const notesBytes = files[`ppt/notesSlides/notesSlide${num}.xml`];
    const notes = notesBytes ? extractDrawingText(notesBytes) : '';
    const parts = [`--- Slide ${num} ---`];
    if (body) parts.push(body);
    if (notes) parts.push(`Notes:\n${notes}`);
    sections.push(parts.join('\n'));
  }
  return sections.join('\n\n').trim();
}

export function extractDocxText(bytes: Uint8Array): string {
  const files = unzipXmlFiltered(
    bytes,
    (name) => name === 'word/document.xml' || name === 'word/footnotes.xml',
  );
  const docBytes = files['word/document.xml'];
  if (!docBytes) throw new Error('DOCX file is missing word/document.xml.');

  const extractDocPart = (xmlBytes: Uint8Array): string => {
    const doc = parseXml(xmlBytes);
    const paragraphs = extractElementsByLocalName(doc, 'p');
    const out: string[] = [];
    for (const p of paragraphs) {
      let buf = '';
      const walk = (node: Node) => {
        if (node.nodeType === 1) {
          const el = node as Element;
          const name = el.localName || el.tagName.split(':').pop() || '';
          if (name === 't') {
            buf += el.textContent ?? '';
            return;
          }
          if (name === 'tab') {
            buf += '\t';
            return;
          }
          if (name === 'br' || name === 'cr') {
            buf += '\n';
            return;
          }
        }
        for (let i = 0; i < node.childNodes.length; i++) {
          walk(node.childNodes[i]!);
        }
      };
      walk(p);
      const trimmed = buf.trim();
      if (trimmed) out.push(trimmed);
    }
    return out.join('\n\n');
  };

  const mainText = extractDocPart(docBytes);
  const footnotesBytes = files['word/footnotes.xml'];
  const footnotesText = footnotesBytes ? extractDocPart(footnotesBytes) : '';
  return footnotesText ? `${mainText}\n\nFootnotes:\n${footnotesText}`.trim() : mainText.trim();
}

let pdfWorkerConfigured = false;

export async function extractPdfText(
  bytes: Uint8Array,
): Promise<{ text: string; pageCount: number }> {
  const pdfjs = await import('pdfjs-dist');
  if (!pdfWorkerConfigured) {
    const workerModule = await import('pdfjs-dist/build/pdf.worker.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
    pdfWorkerConfigured = true;
  }

  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useSystemFonts: false,
  });
  const pdf = await loadingTask.promise;
  try {
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const parts: string[] = [];
      for (const item of content.items) {
        if (typeof item === 'object' && item !== null && 'str' in item) {
          const str = String((item as { str: unknown }).str);
          const hasEol = (item as { hasEOL?: unknown }).hasEOL === true;
          parts.push(hasEol ? `${str}\n` : str);
        }
      }
      const pageText = parts
        .join(' ')
        .replace(/ *\n */g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
      if (pageText) {
        pages.push(`--- Page ${i} ---\n${pageText}`);
      }
    }
    return { text: pages.join('\n\n').trim(), pageCount: pdf.numPages };
  } finally {
    await loadingTask.destroy();
  }
}

export async function fetchBytesCapped(
  url: string,
  credentials: 'omit' | 'include',
  maxBytes: number = MAX_FILE_BYTES,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch.bind(globalThis),
): Promise<Uint8Array> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid download URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Download URL must use HTTPS.');
  }

  const response = await fetchImpl(parsed.href, {
    method: 'GET',
    credentials,
    redirect: 'follow',
  });
  if (!response.ok) {
    throw new Error(`File download failed (HTTP ${response.status}).`);
  }

  const declaredLen = Number.parseInt(response.headers.get('content-length') ?? '', 10);
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new Error(`File exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))} MB.`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    const buf = new Uint8Array(await response.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error(`File exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))} MB.`);
    }
    return buf;
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`File exceeds maximum size of ${Math.round(maxBytes / (1024 * 1024))} MB.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    combined.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return combined;
}

export async function extractFromDownloadedFile(
  req: ExtractFileRequest,
  deps: ExtractFileDeps = {},
): Promise<ExtractFileResult> {
  const format = detectFileFormat(req.contentType, req.filename);
  if (!format) {
    return {
      ok: false,
      error: 'Unsupported file format. Supported formats: PDF, PPTX, DOCX, HTML, and plain text.',
    };
  }

  const maxBytes = Math.min(MAX_FILE_BYTES, Math.max(1024, req.maxBytes ?? MAX_FILE_BYTES));
  const offset = Math.max(0, Math.floor(req.offset ?? 0));
  const maxChars = Math.min(
    MAX_READ_FILE_CHARS,
    Math.max(1, Math.floor(req.maxChars ?? DEFAULT_READ_FILE_CHARS)),
  );

  try {
    const bytes = await fetchBytesCapped(req.downloadUrl, req.credentials, maxBytes, deps.fetch);
    let fullText: string;
    let pageCount: number | null = null;

    if (format === 'pdf') {
      const pdfExtractor = deps.extractPdf ?? extractPdfText;
      const extracted = await pdfExtractor(bytes);
      fullText = extracted.text;
      pageCount = extracted.pageCount;
    } else if (format === 'pptx') {
      fullText = extractPptxText(bytes);
    } else if (format === 'docx') {
      fullText = extractDocxText(bytes);
    } else {
      fullText = extractPlainText(bytes, format === 'html');
    }

    const totalChars = fullText.length;
    const slice = fullText.slice(offset, offset + maxChars);
    const nextOffset = offset + slice.length < totalChars ? offset + slice.length : null;

    return {
      ok: true,
      format,
      text: slice,
      totalChars,
      offset,
      nextOffset,
      truncated: nextOffset !== null,
      pageCount,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to extract text from file.',
    };
  }
}
