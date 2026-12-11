import JSZip from 'jszip';
import type { BookMeta, ChapterRecord } from '../types/novel';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function textToParagraphHtml(text: string): string {
  const blocks = text
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length === 0) return '<p></p>';
  return blocks
    .map((block) => {
      const lines = block
        .split('\n')
        .map((l) => escapeXml(l.trim()))
        .filter(Boolean);
      return `<p>${lines.join('<br/>')}</p>`;
    })
    .join('\n    ');
}

export interface ExportEpubOptions {
  book: BookMeta;
  chapters: ChapterRecord[];
  includeUntranslatedFallback: boolean;
}

export async function exportChaptersAsEpub(options: ExportEpubOptions): Promise<Blob> {
  const { book, chapters, includeUntranslatedFallback } = options;

  const exportList = chapters.filter((ch) =>
    includeUntranslatedFallback
      ? Boolean(ch.translatedText?.trim() || ch.originalText?.trim())
      : Boolean(ch.translatedText?.trim())
  );

  if (exportList.length === 0) {
    throw new Error('No translated chapters available in the selected range to export.');
  }

  const zip = new JSZip();
  const bookUid = `shwenovel-${book.id}`;

  // 1. mimetype MUST be first and uncompressed (STORE)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  // 2. META-INF/container.xml
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  // 3. Myanmar-friendly stylesheet
  zip.file(
    'OEBPS/styles/novel.css',
    `body {
  font-family: "Padauk", "Noto Sans Myanmar", "Myanmar Text", serif;
  line-height: 1.95;
  font-size: 1em;
  margin: 1.2em;
  color: #1c1917;
}
h1.chapter-title {
  font-size: 1.35em;
  font-weight: 700;
  margin-bottom: 1.2em;
  line-height: 1.5;
  border-bottom: 1px solid #d6d3d1;
  padding-bottom: 0.4em;
}
p {
  margin-top: 0;
  margin-bottom: 0.9em;
  text-align: left;
}
`
  );

  const manifestItems: string[] = [
    `<item id="css" href="styles/novel.css" media-type="text/css"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
  ];
  const spineItems: string[] = [];
  const navLinks: string[] = [];
  const ncxPoints: string[] = [];

  exportList.forEach((ch, idx) => {
    const fileId = `chap_${String(idx + 1).padStart(4, '0')}`;
    const fileName = `Text/${fileId}.xhtml`;
    const displayTitle =
      ch.translatedTitle?.trim() ||
      (ch.translatedText
        ? ch.translatedText.split('\n')[0]?.slice(0, 80).trim() || ch.title
        : ch.title);

    const bodyText = ch.translatedText?.trim() ? ch.translatedText : ch.originalText;
    const paragraphs = textToParagraphHtml(bodyText);

    const xhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="my" lang="my">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(displayTitle)}</title>
  <link rel="stylesheet" type="text/css" href="../styles/novel.css"/>
</head>
<body>
  <h1 class="chapter-title">${escapeXml(displayTitle)}</h1>
  ${paragraphs}
</body>
</html>`;

    zip.file(`OEBPS/${fileName}`, xhtml);

    manifestItems.push(
      `<item id="${fileId}" href="${fileName}" media-type="application/xhtml+xml"/>`
    );
    spineItems.push(`<itemref idref="${fileId}"/>`);
    navLinks.push(
      `<li><a href="${fileName}">${escapeXml(`${ch.chapterNumber}. ${displayTitle}`)}</a></li>`
    );
    ncxPoints.push(
      `<navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(`${ch.chapterNumber}. ${displayTitle}`)}</text></navLabel>
      <content src="${fileName}"/>
    </navPoint>`
    );
  });

  // 4. nav.xhtml
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="my" lang="my">
<head>
  <meta charset="utf-8"/>
  <title>Table of Contents</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
      ${navLinks.join('\n      ')}
    </ol>
  </nav>
</body>
</html>`
  );

  // 5. toc.ncx
  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(bookUid)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(book.title)} (Myanmar)</text></docTitle>
  <navMap>
    ${ncxPoints.join('\n    ')}
  </navMap>
</ncx>`
  );

  // 6. content.opf
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">${escapeXml(bookUid)}</dc:identifier>
    <dc:title>${escapeXml(book.title)} (Myanmar)</dc:title>
    <dc:creator>${escapeXml(book.author || 'Unknown')}</dc:creator>
    <dc:language>my</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`
  );

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}
