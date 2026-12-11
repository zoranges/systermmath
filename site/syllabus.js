(() => {
  'use strict';
  const total = 158;
  const byId = id => document.getElementById(id);
  const sheet = byId('syllabus-sheet');
  const viewport = byId('syllabus-viewport');
  const status = byId('syllabus-status');
  const error = byId('syllabus-error');
  const input = byId('syllabus-page');
  const prev = byId('syllabus-prev');
  const next = byId('syllabus-next');
  const zoom = byId('syllabus-zoom');
  let current = 1;
  let request;

  function pageFromHash() {
    const value = Number(new URLSearchParams(location.hash.slice(1)).get('page'));
    return Number.isSafeInteger(value) ? Math.max(1, Math.min(total, value)) : 1;
  }

  async function readPage(page, signal) {
    let content;
    if (typeof globalThis.syllabusPageBytes === 'function') {
      content = await globalThis.syllabusPageBytes(page);
    } else {
      const file = String(page).padStart(3, '0') + '.svgz';
      const response = await fetch('./assets/syllabus-pages/' + file, {signal});
      if (!response.ok) throw new Error('Page unavailable');
      content = await response.arrayBuffer();
    }
    const bytes = content instanceof Uint8Array ? content : new Uint8Array(content);
    let xml;
    if (bytes[0] === 31 && bytes[1] === 139) {
      const plain = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      xml = await new Response(plain).text();
    } else {
      xml = new TextDecoder().decode(bytes);
    }
    const source = new DOMParser().parseFromString(xml, 'image/svg+xml');
    const root = source.documentElement;
    if (source.querySelector('parsererror') || root.localName !== 'svg' ||
        root.namespaceURI !== 'http://www.w3.org/2000/svg') throw new Error('Invalid page');
    if (!root.hasAttribute('viewBox')) {
      const width = parseFloat(root.getAttribute('width'));
      const height = parseFloat(root.getAttribute('height'));
      if (!(width > 0 && height > 0)) throw new Error('Missing page dimensions');
      root.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    }
    return document.importNode(root, true);
  }

  async function displayCurrent() {
    if (request) request.abort();
    const ticket = new AbortController();
    request = ticket;
    const page = pageFromHash();
    current = page;
    input.value = String(page);
    prev.disabled = page === 1;
    next.disabled = page === total;
    error.hidden = true;
    sheet.replaceChildren();
    sheet.setAttribute('aria-busy', 'true');
    sheet.setAttribute('aria-label', '考试大纲第 ' + page + ' 页');
    status.textContent = '正在载入第 ' + page + ' 页';
    document.title = '数学考试大纲 · 第 ' + page + ' 页 · 数海漫游';
    viewport.scrollLeft = 0;
    window.scrollTo(0, 0);
    try {
      const artwork = await readPage(page, ticket.signal);
      if (ticket.signal.aborted) return;
      sheet.replaceChildren(artwork);
      status.textContent = '第 ' + page + ' 页，共 ' + total + ' 页';
    } catch {
      if (ticket.signal.aborted) return;
      status.textContent = '第 ' + page + ' 页载入失败';
      error.hidden = false;
    } finally {
      if (!ticket.signal.aborted) sheet.setAttribute('aria-busy', 'false');
    }
  }

  function navigate(page) {
    if (!Number.isSafeInteger(page) || page < 1 || page > total) return;
    if (page !== current) location.hash = 'page=' + page;
  }
  prev.addEventListener('click', () => navigate(current - 1));
  next.addEventListener('click', () => navigate(current + 1));
  byId('syllabus-pagination').addEventListener('submit', event => {
    event.preventDefault();
    navigate(input.valueAsNumber);
  });
  byId('syllabus-retry').addEventListener('click', displayCurrent);
  zoom.addEventListener('click', () => {
    const expanded = viewport.classList.toggle('is-zoomed');
    zoom.setAttribute('aria-pressed', String(expanded));
    zoom.title = expanded ? '恢复适合页面宽度' : '放大页面';
    if (!expanded) viewport.scrollLeft = 0;
  });
  document.querySelector('.syllabus-skip').addEventListener('click', event => {
    event.preventDefault();
    sheet.focus();
  });
  window.addEventListener('hashchange', displayCurrent);
  displayCurrent();
})();
