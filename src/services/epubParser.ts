import JSZip from 'jszip';

export interface ParsedEpubChapter {
  index: number;
  chapterNumber: number;
  title: string;
  originalText: string;
}

export interface ParsedEpubResult {
  title: string;
  author: string;
  chapters: ParsedEpubChapter[];
}

function resolveRelativePath(baseFilePath: string, relativePath: string): string {
  const cleanRel = decodeURIComponent(relativePath.split('#')[0]);
  if (cleanRel.startsWith('/')) return cleanRel.slice(1);
  const baseDir = baseFilePath.includes('/')
    ? baseFilePath.slice(0, baseFilePath.lastIndexOf('/') + 1)
    : '';
  const combined = baseDir + cleanRel;
  const parts = combined.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function extractReadableTextFromHtml(htmlString: string): {
  heading: string;
  body: string;
} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlString, 'text/html');

  // Remove non-content elements
  const junk = doc.querySelectorAll('script, style, svg, nav, noscript');
  junk.forEach((el) => el.remove());

  const hEl = doc.querySelector('h1, h2, h3, title');
  const heading = (hEl?.textContent || '').replace(/\s+/g, ' ').trim();

  const blockTags = new Set([
    'P',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'LI',
    'BLOCKQUOTE',
    'PRE',
    'DIV',
  ]);

  const lines: string[] = [];
  const root = doc.body || doc.documentElement;

  const walk = (node: Node) => {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      const tag = el.tagName.toUpperCase();

      if (tag === 'BR') {
        lines.push('\n');
        return;
      }

      // If this element has direct block children, recurse; otherwise grab its text cleanly
      const hasBlockChild = Array.from(el.children).some((c) =>
        blockTags.has(c.tagName.toUpperCase())
      );

      if (blockTags.has(tag) && !hasBlockChild) {
        const text = (el.textContent || '')
          .replace(/\r\n/g, '\n')
          .replace(/[ \t]+/g, ' ')
          .trim();
        if (text) {
          lines.push(text);
        }
        return;
      }

      for (const child of Array.from(el.childNodes)) {
        walk(child);
      }
    } else if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      if (text && node.parentElement && !blockTags.has(node.parentElement.tagName.toUpperCase())) {
        lines.push(text);
      }
    }
  };

  if (root) walk(root);

  const cleaned = lines
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { heading, body: cleaned };
}

function isLikelyBoilerplateChapter(title: string, text: string): boolean {
  const t = title.toLowerCase();
  if (
    text.length < 180 &&
    (t.includes('cover') ||
      t.includes('table of contents') ||
      t === 'contents' ||
      t === 'toc' ||
      t.includes('copyright') ||
      t.includes('title page'))
  ) {
    return true;
  }
  return text.trim().length < 25;
}

export async function parseEpubFile(
  file: File,
  onProgress?: (percent: number, message: string) => void
): Promise<ParsedEpubResult> {
  onProgress?.(5, 'Reading EPUB archive...');
  const arrayBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);

  // Locate OPF path via META-INF/container.xml
  let opfPath = '';
  const containerFile = zip.file('META-INF/container.xml');
  if (containerFile) {
    const containerXml = await containerFile.async('string');
    const parser = new DOMParser();
    const doc = parser.parseFromString(containerXml, 'application/xml');
    const rootfile = doc.querySelector('rootfile');
    opfPath = rootfile?.getAttribute('full-path') || '';
  }

  if (!opfPath) {
    const fallbackOpf = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.opf'));
    if (!fallbackOpf) {
      throw new Error('Invalid EPUB: could not find .opf package manifest.');
    }
    opfPath = fallbackOpf;
  }

  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error(`Invalid EPUB: missing package file at ${opfPath}`);
  }

  const opfXml = await opfFile.async('string');
  const parser = new DOMParser();
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const rawTitle =
    opfDoc.querySelector('metadata title, dc\\:title')?.textContent?.trim() ||
    file.name.replace(/\.epub$/i, '');
  const rawAuthor =
    opfDoc.querySelector('metadata creator, dc\\:creator')?.textContent?.trim() || 'Unknown Author';

  // Build manifest map: id -> { href, mediaType, properties }
  const manifestMap = new Map<
    string,
    { href: string; mediaType: string; properties: string }
  >();
  opfDoc.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id') || '';
    const href = item.getAttribute('href') || '';
    const mediaType = item.getAttribute('media-type') || '';
    const properties = item.getAttribute('properties') || '';
    if (id && href) {
      manifestMap.set(id, {
        href: resolveRelativePath(opfPath, href),
        mediaType,
        properties,
      });
    }
  });

  // Collect TOC labels from nav.xhtml or toc.ncx
  const tocTitleMap = new Map<string, string>();
  const navEntry = Array.from(manifestMap.values()).find((m) =>
    m.properties.split(/\s+/).includes('nav')
  );
  if (navEntry && zip.file(navEntry.href)) {
    const navHtml = await zip.file(navEntry.href)!.async('string');
    const navDoc = parser.parseFromString(navHtml, 'text/html');
    navDoc.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      const label = a.textContent?.replace(/\s+/g, ' ').trim();
      if (href && label) {
        const resolved = resolveRelativePath(navEntry.href, href);
        if (!tocTitleMap.has(resolved)) {
          tocTitleMap.set(resolved, label);
        }
      }
    });
  }

  const ncxEntry = Array.from(manifestMap.values()).find(
    (m) => m.mediaType === 'application/x-dtbncx+xml' || m.href.toLowerCase().endsWith('.ncx')
  );
  if (ncxEntry && zip.file(ncxEntry.href)) {
    const ncxXml = await zip.file(ncxEntry.href)!.async('string');
    const ncxDoc = parser.parseFromString(ncxXml, 'application/xml');
    ncxDoc.querySelectorAll('navPoint').forEach((pt) => {
      const label = pt.querySelector('navLabel > text')?.textContent?.replace(/\s+/g, ' ').trim();
      const src = pt.querySelector('content')?.getAttribute('src');
      if (label && src) {
        const resolved = resolveRelativePath(ncxEntry.href, src);
        if (!tocTitleMap.has(resolved)) {
          tocTitleMap.set(resolved, label);
        }
      }
    });
  }

  // Spine order
  let spinePaths: string[] = [];
  opfDoc.querySelectorAll('spine > itemref').forEach((ref) => {
    const idref = ref.getAttribute('idref');
    if (!idref) return;
    const item = manifestMap.get(idref);
    if (
      item &&
      !item.properties.split(/\s+/).includes('nav') &&
      (item.mediaType.includes('html') || /\.(xhtml|html|htm)$/i.test(item.href))
    ) {
      spinePaths.push(item.href);
    }
  });

  if (spinePaths.length === 0) {
    spinePaths = Object.keys(zip.files)
      .filter((k) => /\.(xhtml|html|htm)$/i.test(k) && !k.toLowerCase().includes('nav.'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }

  const chapters: ParsedEpubChapter[] = [];
  const total = spinePaths.length;

  for (let i = 0; i < total; i++) {
    const chapterPath = spinePaths[i];
    const zipEntry = zip.file(chapterPath);
    if (!zipEntry) continue;

    const html = await zipEntry.async('string');
    const { heading, body } = extractReadableTextFromHtml(html);

    const firstLine = body.split('\n')[0]?.trim() || '';
    const candidateTitle =
      tocTitleMap.get(chapterPath) ||
      (heading && heading.length <= 120 ? heading : '') ||
      (firstLine.length <= 90 ? firstLine : `Chapter ${chapters.length + 1}`);

    if (isLikelyBoilerplateChapter(candidateTitle, body)) {
      continue;
    }

    chapters.push({
      index: chapters.length,
      chapterNumber: chapters.length + 1,
      title: candidateTitle,
      originalText: body,
    });

    if (i % 35 === 0) {
      const pct = Math.min(95, Math.round(10 + (i / Math.max(1, total)) * 85));
      onProgress?.(pct, `Parsing chapter ${i + 1} of ${total}...`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  if (chapters.length === 0) {
    throw new Error('No readable chapters were found in this EPUB file.');
  }

  onProgress?.(100, `Loaded ${chapters.length} chapters.`);

  return {
    title: rawTitle,
    author: rawAuthor,
    chapters,
  };
}
