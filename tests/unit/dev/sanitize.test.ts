import { beforeAll, describe, expect, test } from 'vitest';
import {
  captureFilename,
  sanitizeDocument,
  scrambleText,
} from '../../../src/lib/dev/sanitize';

beforeAll(() => {
  const happyDom = (
    window as unknown as {
      happyDOM?: { settings: { handleDisabledFileLoadingAsSuccess: boolean } };
    }
  ).happyDOM;
  if (happyDom) {
    happyDom.settings.handleDisabledFileLoadingAsSuccess = true;
  }
});

describe('scrambleText', () => {
  test('scrambles letters by case, digits to 0, leaves other characters unchanged', () => {
    expect(scrambleText('Jane Doe 93.5%')).toBe('Xxxx Xxx 00.0%');
  });

  test('handles accented letters, punctuation, and whitespace', () => {
    expect(scrambleText('José-María (CS-101)\n')).toBe('Xxxx-Xxxxx (XX-000)\n');
    expect(scrambleText('')).toBe('');
  });
});

describe('sanitizeDocument', () => {
  test('strips personal data and inlines fetched stylesheets', () => {
    document.documentElement.innerHTML = `<head><meta name="csrf-token" content="abc">
      <link rel="stylesheet" href="https://cdn.example/a.css"><script>ENV={}</script></head>
      <body><span title="Jane Doe">Jane Doe</span><img src="https://x/avatar.png" alt="Jane">
      <input name="authenticity_token" value="tok"></body>`;
    const html = sanitizeDocument(
      document,
      new Map([['https://cdn.example/a.css', 'body{color:red}']]),
    );
    for (const leaked of ['Jane', 'abc', 'tok', 'avatar.png', 'ENV={}']) {
      expect(html).not.toContain(leaked);
    }
    expect(html).toContain('body{color:red}');
    expect(html).toContain('Xxxx Xxx');
  });

  test('works on a clone without mutating the source document', () => {
    document.documentElement.innerHTML =
      '<head><title>Secret Course</title></head><body><p>Jane Doe</p><script>window.x=1</script></body>';
    sanitizeDocument(document, new Map());
    expect(document.querySelector('p')?.textContent).toBe('Jane Doe');
    expect(document.querySelector('script')).not.toBeNull();
    expect(document.title).toBe('Secret Course');
  });

  test('scrambles title and attributes but preserves style text', () => {
    document.documentElement.innerHTML = `<head>
      <title>Jane Doe - Dashboard</title>
      <style>.ic-app { color: rgb(10, 20, 30); }</style>
    </head>
    <body>
      <noscript>Private fallback</noscript>
      <input aria-label="Search Jane" placeholder="Enter email" value="jane@uni.edu">
      <a href="/courses/42?tab=home">Biology 101</a>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).toContain('<title>Xxxx Xxx - Xxxxxxxxx</title>');
    expect(html).toContain('.ic-app { color: rgb(10, 20, 30); }');
    expect(html).not.toContain('Private fallback');
    expect(html).not.toContain('<noscript');
    expect(html).toContain('aria-label="Xxxxxx Xxxx"');
    expect(html).toContain('placeholder="Xxxxx xxxxx"');
    expect(html).toContain('value="xxxx@xxx.xxx"');
    expect(html).toContain('href="/courses/42?tab=home"');
    expect(html).toContain('>Xxxxxxx 000</a>');
  });

  test('replaces img src/srcset with 1x1 gray data URI and strips style background-image URLs', () => {
    document.documentElement.innerHTML = `<head></head><body>
      <img src="https://x/avatar.png" srcset="https://x/a1.png 1x, https://x/a2.png 2x">
      <div style="background-image: url('https://x/banner.jpg'); color: blue;"></div>
      <div style="background: #fff url(https://x/bg.png) no-repeat;"></div>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).not.toContain('avatar.png');
    expect(html).not.toContain('a1.png');
    expect(html).not.toContain('a2.png');
    expect(html).not.toContain('banner.jpg');
    expect(html).not.toContain('bg.png');
    expect(html).toContain('data:image/');
    expect(html).toContain('color: blue');
  });

  test('removes JSON-like data-* attributes and keeps plain data-* attributes', () => {
    document.documentElement.innerHTML = `<head></head><body>
      <div data-user='{"name":"Jane"}' data-items=' [1, 2]' data-course-id="123"></div>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).not.toContain('data-user');
    expect(html).not.toContain('data-items');
    expect(html).not.toContain('Jane');
    expect(html).toContain('data-course-id="123"');
  });

  test('rewrites relative url() in inlined CSS and keeps missing stylesheet links', () => {
    document.documentElement.innerHTML = `<head>
      <link rel="stylesheet" href="https://cdn.example/assets/css/app.css">
      <link rel="stylesheet" href="https://cdn.example/missing.css">
    </head><body></body>`;

    const css = [
      `@font-face { src: url('../fonts/lato.woff2'); }`,
      `.icon { background: url("img/icon.svg"); }`,
      `.inline { background: url(data:image/png;base64,AAAA); }`,
      `.clip { clip-path: url(#myClip); }`,
    ].join('\n');

    const html = sanitizeDocument(
      document,
      new Map([['https://cdn.example/assets/css/app.css', css]]),
    );

    expect(html).toContain("url('https://cdn.example/assets/fonts/lato.woff2')");
    expect(html).toContain('url("https://cdn.example/assets/css/img/icon.svg")');
    expect(html).toContain('url(data:image/png;base64,AAAA)');
    expect(html).toContain('url(#myClip)');
    expect(html).not.toContain('app.css');
    expect(html).toContain('https://cdn.example/missing.css');
  });

  test('adds base href with document origin and removes dev capture button', () => {
    document.documentElement.innerHTML = `<head></head><body>
      <button data-oc-dev-capture="true">Save page for testing</button>
      <p>Hello</p>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).toMatch(/<base href="[^"]+\/">/);
    expect(html).not.toContain('data-oc-dev-capture');
    expect(html).not.toContain('Save page for testing');
  });
});

describe('captureFilename', () => {
  test('formats filename with and without tray suffix', () => {
    expect(captureFilename('dashboard', true)).toBe('canvas-dashboard-tray.html');
    expect(captureFilename('grades', false)).toBe('canvas-grades.html');
  });
});
