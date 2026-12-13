// Photo layout for printing: puts photos on US Letter pages at a chosen print size and
// returns one PDF. Used by the dashboard's Print page and by simple mode.
//
// A PDF prints at its real size, so a 4 × 6 photo comes out 4 × 6 inches. Copies are laid
// out on the sheet too (e.g. 9 wallet photos on one page), so they don't depend on the
// printer handling a copies setting.
(function () {
  // Margins most home printers can print inside, so nothing is cut off.
  const PAGE_W = 8.5, PAGE_H = 11, DPI = 200, MARGIN = 0.3;
  // w × h in inches (portrait); cells are turned to fit more per page where that helps.
  const SIZES = {
    full:   { label: 'Whole page', short: 'Whole page' },
    '5x7':  { label: '5 × 7 in',   short: '5 × 7',  w: 5,   h: 7 },
    '4x6':  { label: '4 × 6 in',   short: '4 × 6',  w: 4,   h: 6 },
    wallet: { label: 'Wallet (2.5 × 3.5 in)', short: 'Wallet', w: 2.5, h: 3.5 },
  };

  // Where each photo goes on a page, in inches: { x, y, w, h }.
  function cellsFor(key) {
    if (key === 'full') return [{ x: MARGIN, y: MARGIN, w: PAGE_W - 2 * MARGIN, h: PAGE_H - 2 * MARGIN }];
    const s = SIZES[key];
    const gap = 0.2;
    // Try upright and turned cells; keep whichever fits more on a page.
    const fit = (w, h) => {
      const cols = Math.floor((PAGE_W - 2 * MARGIN + gap) / (w + gap) + 1e-9);
      const rows = Math.floor((PAGE_H - 2 * MARGIN + gap) / (h + gap) + 1e-9);
      return { w, h, cols, rows, n: cols * rows };
    };
    const a = fit(s.w, s.h), b = fit(s.h, s.w);
    const g = b.n > a.n ? b : a;
    const totalW = g.cols * g.w + (g.cols - 1) * gap, totalH = g.rows * g.h + (g.rows - 1) * gap;
    const x0 = (PAGE_W - totalW) / 2, y0 = MARGIN + Math.max(0, (PAGE_H - 2 * MARGIN - totalH) / 2);
    const cells = [];
    for (let r = 0; r < g.rows; r++) for (let c = 0; c < g.cols; c++)
      cells.push({ x: x0 + c * (g.w + gap), y: y0 + r * (g.h + gap), w: g.w, h: g.h });
    return cells;
  }
  const perSheet = key => cellsFor(key).length;
  // How many prints and sheets a job makes, with the last sheet filled up.
  const count = (photos, copies, key) => {
    const per = perSheet(key), sheets = Math.ceil(photos * Math.max(1, copies) / per);
    return { sheets, prints: sheets * per, extra: sheets * per - photos * Math.max(1, copies) };
  };

  async function decode(file) {
    // createImageBitmap turns phone photos the right way up (EXIF orientation).
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {}
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      await new Promise((ok, bad) => { img.onload = ok; img.onerror = bad; img.src = url; });
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }

  // Draws one photo into a cell: turned to match the cell's shape, then cropped to fill it
  // (like a photo lab print). The whole page size shows the whole photo instead.
  function drawPhoto(g, img, cell, fill) {
    const iw = img.width, ih = img.height;
    const cx = cell.x * DPI, cy = cell.y * DPI, cw = cell.w * DPI, ch = cell.h * DPI;
    const turn = (iw > ih) !== (cw > ch) && Math.abs(iw - ih) > 2;
    const w = turn ? ih : iw, h = turn ? iw : ih; // photo size after turning
    const scale = fill ? Math.max(cw / w, ch / h) : Math.min(cw / w, ch / h);
    const dw = w * scale, dh = h * scale;
    g.save();
    g.beginPath(); g.rect(cx, cy, cw, ch); g.clip();
    g.translate(cx + cw / 2, cy + (fill ? ch / 2 : dh / 2)); // whole-page photos sit at the top
    if (turn) g.rotate(Math.PI / 2);
    g.drawImage(img, -(turn ? dh : dw) / 2, -(turn ? dw : dh) / 2, turn ? dh : dw, turn ? dw : dh);
    g.restore();
  }

  // files: image Files; copies: of each; key: a SIZES key. Resolves to a PDF File.
  async function layout(files, copies, key, onProgress) {
    if (!SIZES[key]) key = 'full';
    const cells = cellsFor(key), fill = key !== 'full';
    const list = [];
    for (const f of files) for (let i = 0; i < Math.max(1, copies); i++) list.push(f);
    // Spots left empty on the last sheet get more copies (taking the photos in turn), so
    // "2 per sheet" with one photo gives two prints rather than half a blank page.
    for (let i = 0; list.length % cells.length; i++) list.push(files[i % files.length]);
    const pages = [];
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(PAGE_W * DPI); canvas.height = Math.round(PAGE_H * DPI);
    const g = canvas.getContext('2d');
    const decoded = new Map();
    for (let p = 0; p * cells.length < list.length; p++) {
      g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height);
      for (let i = 0; i < cells.length; i++) {
        const f = list[p * cells.length + i];
        if (!f) break;
        if (!decoded.has(f)) decoded.set(f, await decode(f));
        drawPhoto(g, decoded.get(f), cells[i], fill);
        if (fill) { // a faint line to cut along
          const c = cells[i];
          g.strokeStyle = '#d0d0d0'; g.lineWidth = 1;
          g.strokeRect(c.x * DPI - 0.5, c.y * DPI - 0.5, c.w * DPI + 1, c.h * DPI + 1);
        }
      }
      const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9));
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), w: canvas.width, h: canvas.height });
      onProgress && onProgress(pages.length);
    }
    decoded.forEach(img => img.close && img.close());
    const name = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') + '.pdf' : files.length + ' photos.pdf';
    return new File([pdf(pages)], name, { type: 'application/pdf' });
  }

  // A Letter PDF with one full-page JPEG per page.
  function pdf(pages) {
    const enc = new TextEncoder(), parts = [], offs = [];
    let len = 0;
    const put = p => { const b = typeof p === 'string' ? enc.encode(p) : p; parts.push(b); len += b.length; };
    const obj = (n, body) => { offs[n] = len; put(n + ' 0 obj\n'); body(); put('\nendobj\n'); };
    const n = pages.length, content = 'q 612 0 0 792 0 0 cm /Im0 Do Q';
    const pageObj = i => 3 + i * 3; // page, image, content stream for each page
    put('%PDF-1.4\n');
    obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
    obj(2, () => put(`<< /Type /Pages /Kids [${pages.map((_, i) => pageObj(i) + ' 0 R').join(' ')}] /Count ${n} >>`));
    pages.forEach((pg, i) => {
      const p = pageObj(i);
      obj(p, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`));
      obj(p + 1, () => { put(`<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>\nstream\n`); put(pg.jpeg); put('\nendstream'); });
      obj(p + 2, () => put(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    });
    const total = 3 + n * 3, xref = len;
    let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
    put(x);
    put(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  window.SpoolPhotos = { SIZES, layout, perSheet, count };
})();
