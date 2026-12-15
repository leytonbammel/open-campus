import { zipSync, strToU8 } from 'fflate';
import { describe, expect, test, vi } from 'vitest';
import {
  detectFileFormat,
  extractDocxText,
  extractFromDownloadedFile,
  extractPlainText,
  extractPptxText,
  fetchBytesCapped,
} from '../../../src/lib/mcp/file-extractor';

describe('detectFileFormat', () => {
  test('identifies pdf, pptx, docx, html, and plain text by mime or extension', () => {
    expect(detectFileFormat('application/pdf', 'lecture1.pdf')).toBe('pdf');
    expect(
      detectFileFormat(
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'slides',
      ),
    ).toBe('pptx');
    expect(detectFileFormat('application/octet-stream', 'notes.docx')).toBe('docx');
    expect(detectFileFormat('text/html; charset=utf-8', 'syllabus.html')).toBe('html');
    expect(detectFileFormat('text/plain', 'readme.txt')).toBe('text');
    expect(detectFileFormat(null, 'lab.py')).toBe('text');
    expect(detectFileFormat('video/mp4', 'recording.mp4')).toBeNull();
  });
});

describe('local format extractors', () => {
  test('extracts plain text and html cleanly', () => {
    expect(extractPlainText(strToU8('Hello\r\nWorld  '), false)).toBe('Hello\nWorld');
    expect(extractPlainText(strToU8('<h1>Title</h1><p>Body &amp; notes</p>'), true)).toBe(
      '# Title\n\nBody & notes',
    );
  });

  test('extracts PPTX slides in numeric order along with speaker notes', () => {
    const pptx = zipSync({
      'ppt/slides/slide10.xml': strToU8(
        '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>Tenth slide</a:t></a:r></a:p></p:sld>',
      ),
      'ppt/slides/slide2.xml': strToU8(
        '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>Second slide</a:t></a:r></a:p></p:sld>',
      ),
      'ppt/notesSlides/notesSlide2.xml': strToU8(
        '<p:notes xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>Remember exam date</a:t></a:r></a:p></p:notes>',
      ),
    });

    const text = extractPptxText(pptx);
    expect(text).toBe('--- Slide 2 ---\nSecond slide\nNotes:\nRemember exam date\n\n--- Slide 10 ---\nTenth slide');
  });

  test('extracts DOCX paragraphs preserving line breaks and tabs', () => {
    const docx = zipSync({
      'word/document.xml': strToU8(
        '<w:document xmlns:w="urn:w"><w:body>' +
          '<w:p><w:r><w:t>First</w:t><w:tab/><w:t>Col</w:t></w:r></w:p>' +
          '<w:p><w:r><w:t>Line 1</w:t><w:br/><w:t>Line 2</w:t></w:r></w:p>' +
          '</w:body></w:document>',
      ),
    });

    expect(extractDocxText(docx)).toBe('First\tCol\n\nLine 1\nLine 2');
  });
});

describe('fetchBytesCapped & extractFromDownloadedFile', () => {
  test('rejects non-HTTPS download URLs and enforces byte caps', async () => {
    await expect(fetchBytesCapped('http://cdn.example/file.pdf', 'omit', 1024)).rejects.toThrow(
      /HTTPS/,
    );

    const oversizedFetch = vi.fn(async () =>
      new Response(new Uint8Array(2048), {
        status: 200,
        headers: { 'content-length': '2048' },
      }),
    );
    await expect(
      fetchBytesCapped('https://cdn.example/big.pdf', 'omit', 1024, oversizedFetch as unknown as typeof fetch),
    ).rejects.toThrow(/maximum size/);
  });

  test('downloads and paginates extracted text cleanly', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.method).toBe('GET');
      expect(init?.credentials).toBe('omit');
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });

    const result = await extractFromDownloadedFile(
      {
        downloadUrl: 'https://cdn.inscloudgate.net/file',
        credentials: 'omit',
        contentType: 'application/pdf',
        filename: 'slides.pdf',
        offset: 5,
        maxChars: 10,
      },
      {
        fetch: fetchMock as unknown as typeof fetch,
        extractPdf: async () => ({ text: '0123456789ABCDEFGHIJ', pageCount: 3 }),
      },
    );

    expect(result).toEqual({
      ok: true,
      format: 'pdf',
      text: '56789ABCDE',
      totalChars: 20,
      offset: 5,
      nextOffset: 15,
      truncated: true,
      pageCount: 3,
    });
  });

  test('returns clean error for unsupported file formats without fetching', async () => {
    const fetchMock = vi.fn();
    const result = await extractFromDownloadedFile(
      {
        downloadUrl: 'https://cdn.inscloudgate.net/video.mp4',
        credentials: 'omit',
        contentType: 'video/mp4',
        filename: 'lecture.mp4',
      },
      { fetch: fetchMock as unknown as typeof fetch },
    );
    expect(result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
