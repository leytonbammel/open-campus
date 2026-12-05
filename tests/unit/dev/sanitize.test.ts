import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { mountDevCaptureButton } from '../../../src/content/dev-capture';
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
      <input name="search_query" aria-label="Search Jane" placeholder="Enter email" value="jane@uni.edu">
      <a href="/courses/42?tab=home">Biology 101</a>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).toContain('<title>Xxxx Xxx - Xxxxxxxxx</title>');
    expect(html).toContain('.ic-app { color: rgb(10, 20, 30); }');
    expect(html).not.toContain('Private fallback');
    expect(html).not.toContain('<noscript');
    expect(html).toContain('name="search_query"');
    expect(html).toContain('aria-label="Xxxxxx Xxxx"');
    expect(html).toContain('placeholder="Xxxxx xxxxx"');
    expect(html).toContain('value="xxxx@xxx.xxx"');
    expect(html).toContain('href="/courses/42"');
    expect(html).not.toContain('tab=home');
    expect(html).toContain('>Xxxxxxx 000</a>');
  });

  test('enforces attribute allowlist and sanitizes href / xlink:href', () => {
    document.documentElement.innerHTML = `<head></head><body>
      <a href="mailto:jane@uni.edu" name="JaneAnchor">Email</a>
      <a href="tel:+15551234567">Call</a>
      <a href="/files/1/download?verifier=SECRETTOKEN#page=2">Download</a>
      <div class="card" id="c1" role="region" aria-expanded="true" aria-valuetext="93 out of 100"
           data-testid="course-card" data-tooltip="Jane Doe" data-html-tooltip-title="Grade: 93%"
           data-user='{"name":"Jane"}' data-items=' [1, 2]'>
      </div>
      <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
        <path d="M0 0h24v24H0z" fill="currentColor"></path>
        <use xlink:href="https://cdn.example/icons.svg?token=SECRET#icon"></use>
        <use xlink:href="mailto:jane@uni.edu"></use>
      </svg>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    for (const leaked of [
      'jane@uni.edu',
      '15551234567',
      'SECRETTOKEN',
      'page=2',
      'JaneAnchor',
      'Jane Doe',
      'Grade: 93%',
      '93 out of 100',
      'data-user',
      'data-items',
      'token=SECRET',
    ]) {
      expect(html).not.toContain(leaked);
    }

    expect(html).toContain('href="#"');
    expect(html).toContain('href="/files/1/download"');
    expect(html).toContain('class="card"');
    expect(html).toContain('id="c1"');
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-valuetext="00 xxx xx 000"');
    expect(html).toContain('data-testid="course-card"');
    expect(html).toContain('data-tooltip="Xxxx Xxx"');
    expect(html).toContain('data-html-tooltip-title="Xxxxx: 00%"');
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('d="M0 0h24v24H0z"');
    expect(html).toContain('xlink:href="https://cdn.example/icons.svg"');
  });

  test('removes all meta tags except charset and viewport', () => {
    document.documentElement.innerHTML = `<head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta property="og:title" content="Jane Doe Profile">
      <meta name="csrf-token" content="secret-csrf">
      <meta name="description" content="Private course notes">
    </head><body></body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(html).not.toContain('Jane Doe Profile');
    expect(html).not.toContain('og:title');
    expect(html).not.toContain('secret-csrf');
    expect(html).not.toContain('Private course notes');
  });

  test('sanitizes img, iframe, video, audio, source, track, embed, object, and inline styles', () => {
    document.documentElement.innerHTML = `<head></head><body>
      <img src="https://x/avatar.png" srcset="https://x/a1.png 1x, https://x/a2.png 2x">
      <iframe srcdoc="<p>Jane Doe</p>" src="https://lti.example/launch?user=Jane"></iframe>
      <video poster="https://x/poster.jpg" src="https://x/vid.mp4">
        <source src="https://x/src.mp4" srcset="https://x/s1.png 1x">
        <track src="https://x/captions.vtt">
      </video>
      <audio src="https://x/audio.mp3"></audio>
      <embed src="https://x/doc.pdf">
      <object data="https://x/obj.pdf"></object>
      <div style="background-image: url('https://x/banner.jpg'); color: blue;"></div>
      <div style="background: #fff url(https://x/bg.png) no-repeat;"></div>
      <div style="background-image: image-set('https://x/hi.png' 2x, 'https://x/lo.png' 1x); color: green;"></div>
      <div style="background-image: -webkit-image-set(url('https://x/w.png') 1x); padding: 4px;"></div>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    for (const leaked of [
      'avatar.png',
      'a1.png',
      'a2.png',
      'Jane Doe',
      'srcdoc',
      'lti.example',
      'poster.jpg',
      'vid.mp4',
      'src.mp4',
      's1.png',
      'captions.vtt',
      'audio.mp3',
      'doc.pdf',
      'obj.pdf',
      'banner.jpg',
      'bg.png',
      'hi.png',
      'lo.png',
      'w.png',
    ]) {
      expect(html).not.toContain(leaked);
    }

    expect(html).toContain('data:image/');
    expect(html).toContain('about:blank');
    expect(html).toContain('color: blue');
    expect(html).toContain('color: green');
    expect(html).toContain('padding: 4px');
  });

  test('removes comment nodes and template elements', () => {
    document.documentElement.innerHTML = `<head><!-- Header secret: Jane Doe --></head><body>
      <!-- Body secret: Grade 93% -->
      <template><div class="secret">Jane Doe in template</div></template>
      <p>Visible</p>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).not.toContain('Header secret');
    expect(html).not.toContain('Body secret');
    expect(html).not.toContain('<!--');
    expect(html).not.toContain('Jane Doe');
    expect(html).not.toContain('<template');
    expect(html).toContain('<p>Xxxxxxx</p>');
  });

  test('inlines stylesheets preserving media and drops alternate/disabled stylesheet links', () => {
    document.documentElement.innerHTML = `<head>
      <link rel="stylesheet" href="https://cdn.example/assets/css/app.css">
      <link rel="stylesheet" media="print" href="https://cdn.example/print.css">
      <link rel="alternate stylesheet" href="https://cdn.example/alt.css">
      <link rel="stylesheet" disabled href="https://cdn.example/off.css">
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
      new Map([
        ['https://cdn.example/assets/css/app.css', css],
        ['https://cdn.example/print.css', 'body{font-size:10pt}'],
        ['https://cdn.example/alt.css', 'body{color:purple}'],
        ['https://cdn.example/off.css', 'body{color:orange}'],
      ]),
    );

    expect(html).toContain("url('https://cdn.example/assets/fonts/lato.woff2')");
    expect(html).toContain('url("https://cdn.example/assets/css/img/icon.svg")');
    expect(html).toContain('url(data:image/png;base64,AAAA)');
    expect(html).toContain('url(#myClip)');
    expect(html).toContain('<style media="print">body{font-size:10pt}</style>');
    expect(html).not.toContain('app.css');
    expect(html).not.toContain('alt.css');
    expect(html).not.toContain('color:purple');
    expect(html).not.toContain('off.css');
    expect(html).not.toContain('color:orange');
    expect(html).toContain('https://cdn.example/missing.css');
  });

  test('preserves same-document fragment hrefs for SVG sprites while dropping fragments elsewhere', () => {
    document.documentElement.innerHTML = `<head></head><body>
      <svg>
        <use href="#icon-x"></use>
        <use xlink:href="#icon_y:1.2-z"></use>
        <use href="#123-invalid"></use>
      </svg>
      <a href="/courses/12#secret-section">Link</a>
      <a href="#main-content">Skip</a>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).toContain('href="#icon-x"');
    expect(html).toContain('xlink:href="#icon_y:1.2-z"');
    expect(html).toContain('href="#main-content"');
    expect(html).toContain('href="#"');
    expect(html).toContain('href="/courses/12"');
    expect(html).not.toContain('secret-section');
    expect(html).not.toContain('123-invalid');
  });

  test('preserves extended SVG, HTML, and ARIA rendering attributes', () => {
    document.documentElement.innerHTML = `<head></head><body>
      <svg focusable="false" version="1.1">
        <defs>
          <linearGradient gradientUnits="userSpaceOnUse" gradientTransform="rotate(90)" spreadMethod="pad">
            <stop offset="50%" stop-color="#fff" stop-opacity="0.5"></stop>
          </linearGradient>
          <clipPath clipPathUnits="objectBoundingBox" id="c"></clipPath>
        </defs>
        <path clip-path="url(#c)" mask="url(#m)" filter="url(#f)"
              stroke-linecap="round" stroke-linejoin="bevel" stroke-dasharray="4 2"
              stroke-dashoffset="1" stroke-miterlimit="4" fill-opacity="0.8" stroke-opacity="0.9"></path>
        <text font-size="14" font-weight="600" text-anchor="middle" dominant-baseline="central">Hi</text>
      </svg>
      <table aria-rowcount="10" aria-colcount="4">
        <colgroup><col span="2"></colgroup>
        <tr><th scope="col" headers="h1" align="left" valign="top" nowrap aria-sort="ascending" aria-colindex="1" aria-rowindex="1">Col</th></tr>
      </table>
      <ol start="3" reversed><li aria-posinset="3" aria-setsize="5">Item</li></ol>
      <textarea rows="4" cols="20" aria-invalid="true" aria-required="true" aria-readonly="false"></textarea>
      <select size="3" aria-multiselectable="true" aria-busy="false"></select>
      <a href="/x" target="_blank">Open</a>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    for (const expected of [
      'focusable="false"',
      'version="1.1"',
      'gradientUnits="userSpaceOnUse"',
      'gradientTransform="rotate(90)"',
      'spreadMethod="pad"',
      'offset="50%"',
      'stop-color="#fff"',
      'stop-opacity="0.5"',
      'clipPathUnits="objectBoundingBox"',
      'clip-path="url(#c)"',
      'mask="url(#m)"',
      'filter="url(#f)"',
      'stroke-linecap="round"',
      'stroke-linejoin="bevel"',
      'stroke-dasharray="4 2"',
      'stroke-dashoffset="1"',
      'stroke-miterlimit="4"',
      'fill-opacity="0.8"',
      'stroke-opacity="0.9"',
      'font-size="14"',
      'font-weight="600"',
      'text-anchor="middle"',
      'dominant-baseline="central"',
      'span="2"',
      'scope="col"',
      'headers="h1"',
      'align="left"',
      'valign="top"',
      'nowrap',
      'start="3"',
      'reversed',
      'rows="4"',
      'cols="20"',
      'size="3"',
      'target="_blank"',
      'aria-invalid="true"',
      'aria-sort="ascending"',
      'aria-busy="false"',
      'aria-required="true"',
      'aria-readonly="false"',
      'aria-multiselectable="true"',
      'aria-posinset="3"',
      'aria-setsize="5"',
      'aria-colcount="4"',
      'aria-rowcount="10"',
      'aria-colindex="1"',
      'aria-rowindex="1"',
    ]) {
      expect(html).toContain(expected);
    }
  });

  test('replaces SVG image and feImage href/xlink:href with 1x1 gray data URI', () => {
    document.documentElement.innerHTML = `<head></head><body>
      <svg>
        <image href="https://x/avatars/Jane.png"></image>
        <image xlink:href="https://x/avatars/Doe.png"></image>
        <filter><feImage href="https://x/avatars/Secret.png"></feImage></filter>
      </svg>
    </body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).not.toContain('Jane.png');
    expect(html).not.toContain('Doe.png');
    expect(html).not.toContain('Secret.png');
    expect(html).toContain('data:image/svg+xml');
  });

  test('keeps full absolute href including query string on un-inlined stylesheet links', () => {
    document.documentElement.innerHTML = `<head>
      <link rel="stylesheet" href="/assets/brand.css?v=12345&theme=dark">
    </head><body></body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).toContain('href="http://localhost:3000/assets/brand.css?v=12345&amp;theme=dark"');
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

describe('sanitizeDocument CSSOM capture', () => {
  afterEach(() => {
    (document as unknown as { adoptedStyleSheets: CSSStyleSheet[] }).adoptedStyleSheets = [];
  });

  test('captures rules inserted through the CSSOM into an empty style element', () => {
    document.documentElement.innerHTML = `<head>
      <style data-emotion="css" media="screen"></style>
      <style>.static { display: flex; }</style>
    </head><body><button class="css-11xkk0o-baseButton">Go</button></body>`;
    const emotion = document.querySelector('style') as HTMLStyleElement;
    emotion.sheet!.insertRule('.css-11xkk0o-baseButton { display: inline-block; }', 0);
    emotion.sheet!.insertRule('.css-13d9bqs-view { position: absolute; }', 1);

    const html = sanitizeDocument(document, new Map());
    expect(html).toContain('.css-11xkk0o-baseButton { display: inline-block; }');
    expect(html).toContain('.css-13d9bqs-view { position: absolute; }');
    expect(html).toMatch(/<style[^>]*media="screen"[^>]*>\.css-11xkk0o-baseButton/);
    expect(html).toContain('.static { display: flex; }');
    expect(emotion.textContent).toBe('');
  });

  test('captures document.adoptedStyleSheets as style elements appended to head in order', () => {
    document.documentElement.innerHTML =
      '<head><style>.first { color: red; }</style></head><body></body>';
    const a = new CSSStyleSheet();
    a.replaceSync('.adopted-a { color: blue; }');
    const b = new CSSStyleSheet();
    b.replaceSync('.adopted-b { color: green; }');
    (document as unknown as { adoptedStyleSheets: CSSStyleSheet[] }).adoptedStyleSheets = [a, b];

    const html = sanitizeDocument(document, new Map());
    const head = html.slice(0, html.indexOf('</head>'));
    const first = head.indexOf('.first { color: red; }');
    const adoptedA = head.indexOf('<style>.adopted-a { color: blue; }</style>');
    const adoptedB = head.indexOf('<style>.adopted-b { color: green; }</style>');
    expect(first).toBeGreaterThan(-1);
    expect(adoptedA).toBeGreaterThan(first);
    expect(adoptedB).toBeGreaterThan(adoptedA);
  });

  test('falls back to CSSOM rules for linked stylesheets whose fetch failed', () => {
    document.documentElement.innerHTML = `<head>
      <link rel="stylesheet" media="screen" href="https://cdn.example/dist/unfetched.css">
    </head><body></body>`;
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.from-cssom { background: url("img/bg.svg"); }');
    Object.defineProperty(document.querySelector('link')!, 'sheet', { value: sheet });

    const html = sanitizeDocument(document, new Map());
    expect(html).toContain(
      '<style media="screen">.from-cssom { background: url("https://cdn.example/dist/img/bg.svg"); }</style>',
    );
    expect(html).not.toContain('unfetched.css');
  });

  test('drops user-content and oversized data/blob urls from captured CSS', () => {
    const bigData = `data:image/png;base64,${'A'.repeat(5000)}`;
    document.documentElement.innerHTML = '<head><style></style></head><body></body>';
    const sheet = (document.querySelector('style') as HTMLStyleElement).sheet!;
    const rules = [
      '.thumb { background-image: url("/images/thumbnails/123/abc"); }',
      '.avatar { background-image: url("/images/users/42-abc"); }',
      '.user { background-image: url("/users/42/avatar.png"); }',
      '.file { background-image: url("/files/9/download"); }',
      '.course-file { background-image: url("/courses/7/files/9/preview"); }',
      `.big { background-image: url("${bigData}"); }`,
      '.blob { background-image: url("blob:https://canvas.example/1234"); }',
      '.icon { background-image: url("data:image/svg+xml,%3Csvg%3E%3C/svg%3E"); }',
      '.static { background-image: url("/dist/images/logo.svg"); }',
    ];
    rules.forEach((rule, i) => sheet.insertRule(rule, i));

    const html = sanitizeDocument(document, new Map());
    for (const leaked of [
      'thumbnails',
      '/images/users',
      '/users/42',
      '/files/9',
      'blob:',
      'AAAAAAAAAA',
    ]) {
      expect(html).not.toContain(leaked);
    }
    expect(html).toContain('.thumb { background-image: none; }');
    expect(html).toContain('.big { background-image: none; }');
    expect(html).toContain('url("data:image/svg+xml,%3Csvg%3E%3C/svg%3E")');
    expect(html).toContain('url("http://localhost:3000/dist/images/logo.svg")');
  });

  test('scrambles content strings except empty, single-character, and escape values', () => {
    document.documentElement.innerHTML = `<head><style>
      /* Owner: Jane Doe */
      .label::before { content: "Jane Doe"; }
      .empty::after { content: ""; }
      .bullet::before { content: "•"; }
      .icon::before { content: "\\f101"; }
      .quoted::before { content: 'Grade: 93%' attr(title); }
      .layout { align-content: center; justify-content: space-between; }
    </style></head><body></body>`;

    const html = sanitizeDocument(document, new Map());
    expect(html).not.toContain('Jane Doe');
    expect(html).not.toContain('Owner');
    expect(html).not.toContain('/*');
    expect(html).not.toContain('Grade: 93%');
    expect(html).toContain('content: "Xxxx Xxx"');
    expect(html).toContain('content: ""');
    expect(html).toContain('content: "•"');
    expect(html).toContain('content: "\\f101"');
    expect(html).toContain("content: 'Xxxxx: 00%' attr(title)");
    expect(html).toContain('align-content: center; justify-content: space-between;');
  });

  test('sanitizes fetched linked stylesheet text the same way', () => {
    document.documentElement.innerHTML =
      '<head><link rel="stylesheet" href="https://canvas.example/dist/app.css"></head><body></body>';
    const html = sanitizeDocument(
      document,
      new Map([
        [
          'https://canvas.example/dist/app.css',
          '/* build 1 */ .x { content: "Jane Doe"; background: url(../../images/thumbnails/5/z); }',
        ],
      ]),
    );
    expect(html).not.toContain('Jane Doe');
    expect(html).not.toContain('build 1');
    expect(html).not.toContain('thumbnails');
    expect(html).toContain('.x { content: "Xxxx Xxx"; background: none; }');
  });
});

describe('sanitizeDocument CSS privacy (fix round 1)', () => {
  const fetchedCss = (css: string, href = 'https://canvas.example/dist/app.css'): string => {
    document.documentElement.innerHTML = `<head><link rel="stylesheet" href="${href}"></head><body></body>`;
    return sanitizeDocument(document, new Map([[href, css]]));
  };
  const runtimeCss = (rules: string[], head = ''): string => {
    document.documentElement.innerHTML = `<head>${head}<style></style></head><body></body>`;
    const sheet = (document.querySelector('style') as HTMLStyleElement).sheet!;
    rules.forEach((rule, i) => sheet.insertRule(rule, i));
    return sanitizeDocument(document, new Map());
  };

  test('decodes escapes in multi-character content strings before scrambling', () => {
    const html = fetchedCss(
      '.a::before { content: "\\4a \\61 \\6e \\65 "; } .b::before { content: "\\J\\o\\h\\n"; } .c::before { content: "\\201C"; }',
    );
    expect(html).toContain('.a::before { content: "Xxxx"; }');
    expect(html).toContain('.b::before { content: "Xxxx"; }');
    expect(html).toContain('.c::before { content: "\\201C"; }');
    expect(html).not.toContain('\\4a');
    expect(html).not.toContain('\\J');
  });

  test('does not scramble url() and image-set() arguments inside content', () => {
    const svg = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E';
    const html = runtimeCss([
      '.arrow::after { content: url("/dist/images/arrow.svg"); }',
      `.dot::after { content: url("${svg}"); }`,
      '.set::after { content: image-set("/dist/images/hi.png" 2x); }',
    ]);
    expect(html).toContain('content: url("http://localhost:3000/dist/images/arrow.svg")');
    expect(html).toContain(`content: url("${svg}")`);
    expect(html).toContain('image-set("http://localhost:3000/dist/images/hi.png" 2x)');
  });

  test('runtime CSS keeps only allowlisted URLs', () => {
    const html = runtimeCss(
      [
        '.g1 { background-image: url("https://secure.gravatar.com/avatar/abc123"); }',
        '.g2 { background-image: url("https://instructure-uploads.s3.amazonaws.com/account_1/attachments/9/me.png"); }',
        '.other { background-image: url("https://elsewhere.example/dist/x.png"); }',
        '.page-api { background-image: url("/api/v1/courses/1/x.png"); }',
        '.cdn { background-image: url("https://du11.cloudfront.net/dist/images/logo.svg"); }',
        '.same { background-image: url("/dist/images/logo.svg"); }',
        '.font { src: url("/fonts/lato.woff2"); }',
      ],
      '<link rel="stylesheet" href="https://du11.cloudfront.net/dist/brandable_css/app.css">',
    );
    for (const leaked of ['gravatar', 'amazonaws', 'elsewhere.example', '/api/v1']) {
      expect(html).not.toContain(leaked);
    }
    expect(html).toContain('.g1 { background-image: none; }');
    expect(html).toContain('.g2 { background-image: none; }');
    expect(html).toContain('.other { background-image: none; }');
    expect(html).toContain('.page-api { background-image: none; }');
    expect(html).toContain('url("https://du11.cloudfront.net/dist/images/logo.svg")');
    expect(html).toContain('url("http://localhost:3000/dist/images/logo.svg")');
    expect(html).toContain('url("http://localhost:3000/fonts/lato.woff2")');
  });

  test('decodes CSS escapes and percent-encoding before classifying URLs', () => {
    const html = fetchedCss(
      [
        '.esc { background: url(\\2f images/thumbnails/1/abc); }',
        '.pct { background: url(/%69mages/thumbnails/5/z); }',
        '.set { background-image: image-set("/images/thumbnails/7/x" 1x); }',
      ].join('\n'),
      'https://canvas.example/dist/app.css',
    );
    expect(html).not.toContain('thumbnails');
    expect(html).toContain('.esc { background: none; }');
    expect(html).toContain('.pct { background: none; }');
    expect(html).toContain('.set { background-image: image-set(none 1x); }');
  });

  test('treats @import strings as URLs', () => {
    const html = fetchedCss('@import "/files/3/x.css";\n@import "theme.css";\n.a { color: red; }');
    expect(html).not.toContain('/files/3');
    expect(html).toContain('@import none;');
    expect(html).toContain('@import "https://canvas.example/dist/theme.css";');
  });

  test('scrambles text strings in custom properties, list-style-type and quotes but not attribute selectors', () => {
    const html = fetchedCss(
      [
        ':root { --who: "Ada Lovelace"; }',
        'ul { list-style-type: "Grace"; }',
        'q { quotes: "Alan" "Turing"; }',
        'a[title="Keep Me"] { font-family: "Lato Extended"; }',
      ].join('\n'),
    );
    for (const leaked of ['Ada Lovelace', 'Grace', 'Alan', 'Turing']) {
      expect(html).not.toContain(leaked);
    }
    expect(html).toContain('--who: "Xxx Xxxxxxxx"');
    expect(html).toContain('list-style-type: "Xxxxx"');
    expect(html).toContain('quotes: "Xxxx" "Xxxxxx"');
    expect(html).toContain('a[title="Keep Me"] { font-family: "Lato Extended"; }');
  });

  test('keeps large data: URLs in fetched static stylesheets but drops them from runtime CSS', () => {
    const big = `data:image/svg+xml,${'%3Cg%2F%3E'.repeat(400)}`;
    const staticHtml = fetchedCss(`.logo { background: url("${big}"); }`);
    expect(staticHtml).toContain(big);

    const runtimeHtml = runtimeCss([`.logo { background: url("${big}"); }`]);
    expect(runtimeHtml).not.toContain(big);
    expect(runtimeHtml).toContain('.logo { background: none; }');
  });

  test('falls back to style textContent when source and clone style counts differ', () => {
    document.documentElement.innerHTML = '<head><style>.text { display: flex; }</style></head><body></body>';
    const style = document.querySelector('style') as HTMLStyleElement;
    style.sheet!.insertRule('.cssom-only { display: grid; }', 1);
    const original = document.querySelectorAll.bind(document);
    const spy = vi
      .spyOn(document, 'querySelectorAll')
      .mockImplementation(((selector: string) =>
        selector === 'style' ? original('style, title') : original(selector)) as typeof document.querySelectorAll);
    document.head.append(document.createElement('title'));
    try {
      const html = sanitizeDocument(document, new Map());
      expect(html).toContain('.text { display: flex; }');
      expect(html).not.toContain('.cssom-only');
    } finally {
      spy.mockRestore();
    }
  });

  test('keeps a linked stylesheet whose CSSOM throws SecurityError', () => {
    document.documentElement.innerHTML =
      '<head><link rel="stylesheet" href="https://other.example/x.css"></head><body></body>';
    const sheet = {
      get cssRules(): CSSRuleList {
        throw new DOMException('cross-origin', 'SecurityError');
      },
    } as unknown as CSSStyleSheet;
    Object.defineProperty(document.querySelector('link')!, 'sheet', { value: sheet });

    const html = sanitizeDocument(document, new Map());
    expect(html).toContain('<link rel="stylesheet" href="https://other.example/x.css">');
  });
});

describe('sanitizeDocument CSS privacy (fix round 2)', () => {
  test('requires static asset paths on stylesheet origins in runtime CSS', () => {
    document.documentElement.innerHTML = `<head>
      <link rel="stylesheet" href="https://instructure-uploads.s3.amazonaws.com/account_1/attachments/5/theme.css">
      <link rel="stylesheet" href="https://du11.cloudfront.net/dist/brandable_css/app.css">
      <style></style>
    </head><body></body>`;
    const sheet = (document.querySelector('style') as HTMLStyleElement).sheet!;
    sheet.insertRule(
      '.att { background-image: url("https://instructure-uploads.s3.amazonaws.com/account_1/attachments/9/me.png"); }',
      0,
    );
    sheet.insertRule('.cdn-other { background-image: url("https://du11.cloudfront.net/api/x.png"); }', 1);
    sheet.insertRule('.cdn { background-image: url("https://du11.cloudfront.net/dist/images/logo.svg"); }', 2);

    const html = sanitizeDocument(document, new Map());
    expect(html).not.toContain('attachments/9');
    expect(html).not.toContain('cloudfront.net/api');
    expect(html).toContain('.att { background-image: none; }');
    expect(html).toContain('.cdn-other { background-image: none; }');
    expect(html).toContain('url("https://du11.cloudfront.net/dist/images/logo.svg")');
  });

  test('classifies quoted strings inside url() and src() even when the token is irregular', () => {
    document.documentElement.innerHTML =
      '<head><link rel="stylesheet" href="https://canvas.example/dist/app.css"></head><body></body>';
    const html = sanitizeDocument(
      document,
      new Map([
        [
          'https://canvas.example/dist/app.css',
          [
            '.a { background: url("/images/thumbnails/1/a"/**/); }',
            '.b { background: url( "/users/4/x.png" /**/ ); }',
            '.c { background: src("/files/2/y.png"); }',
            '.d { background: url("ok.svg"/**/); }',
          ].join('\n'),
        ],
      ]),
    );
    for (const leaked of ['thumbnails', '/users/4', '/files/2']) {
      expect(html).not.toContain(leaked);
    }
    expect(html).toContain('.a { background: url(none); }');
    expect(html).toContain('.c { background: src(none); }');
    expect(html).toContain('.d { background: url("https://canvas.example/dist/ok.svg"); }');
  });

  test('percent-decodes valid sequences even when the path has a malformed one', () => {
    document.documentElement.innerHTML =
      '<head><link rel="stylesheet" href="https://canvas.example/dist/app.css"></head><body></body>';
    const html = sanitizeDocument(
      document,
      new Map([['https://canvas.example/dist/app.css', '.a { background: url(/%69mages/thumbnails/1/a%ZZ); }']]),
    );
    expect(html).not.toContain('thumbnails');
    expect(html).toContain('.a { background: none; }');
  });
});

describe('captureFilename', () => {
  test('formats filename with and without tray suffix', () => {
    expect(captureFilename('dashboard', true)).toBe('canvas-dashboard-tray.html');
    expect(captureFilename('grades', false)).toBe('canvas-grades.html');
  });
});

describe('mountDevCaptureButton', () => {
  test('logs error and shows failure label for 3 seconds when capture fails', async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const sendSpy = vi
      .spyOn(browser.runtime, 'sendMessage')
      .mockRejectedValueOnce(new Error('network down'));

    try {
      document.documentElement.innerHTML =
        '<head><link rel="stylesheet" href="https://cdn.example/a.css"></head><body></body>';
      const button = mountDevCaptureButton(document);
      expect(button).not.toBeNull();

      button!.click();
      await vi.waitFor(() => {
        expect(button!.textContent).toBe('Capture failed — see console');
      });
      expect(errorSpy).toHaveBeenCalled();

      vi.advanceTimersByTime(3000);
      expect(button!.textContent).toBe('Save page for testing');
      expect(button!.disabled).toBe(false);
    } finally {
      sendSpy.mockRestore();
      errorSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
