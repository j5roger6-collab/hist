// Редактор сайта «Учебники в картинках» — отдельный инструмент, не часть сайта.
// Данные берёт из соседней папки ../site (или из папки, открытой через диалог),
// правки держит в памяти и записывает только по кнопке «Сохранить».
(function () {
  const $ = id => document.getElementById(id);
  const SITE_BASE = window.SITE_BASE || '../';
  const STANDARD_CATS = ['Иллюстрации и документы', 'Портреты', 'Фотографии', 'Карты', 'Живопись', 'Плакаты', 'Символика и предметы', 'Схемы и диаграммы'];

  let catalog = null;              // {textbooks:[...]}
  let booksData = {};              // id -> {book_id, count, items:[...]}
  let dirHandle = null;            // папка сайта, если открыли через диалог (прямая запись)
  let currentId = null;
  let currentIdx = -1;             // выбранная картинка в items текущего учебника
  let dirtyBooks = new Set();
  let catalogDirty = false;
  let pendingAssets = [];          // {bookId, file, blob, thumbBlob, url}
  let pendingFileDeletes = [];     // пути от корня сайта, напр. data/xxx.json, images/xxx/img-1.jpg
  const urlCache = new Map();

  const currentBook = () => catalog?.textbooks.find(b => b.id === currentId) || null;
  const currentData = () => booksData[currentId] || null;
  const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

  function setDirty(bookId) {
    if (bookId) dirtyBooks.add(bookId); else catalogDirty = true;
    updateSaveState();
  }
  function isDirty() { return catalogDirty || dirtyBooks.size || pendingAssets.length || pendingFileDeletes.length; }
  function updateSaveState() {
    const el = $('save-state');
    el.textContent = isDirty() ? '● Есть несохранённые изменения' : 'Все изменения сохранены';
    el.classList.toggle('dirty', !!isDirty());
    $('btn-download').disabled = !isDirty();
    $('btn-save-folder').disabled = !dirHandle;
  }

  // ---------- источники данных ----------
  function scriptLoad(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = rej;
      document.head.appendChild(s);
    });
  }
  async function loadBookAdjacent(book) {
    if (window.BOOK_DATA && window.BOOK_DATA[book.id]) return window.BOOK_DATA[book.id];
    await scriptLoad(SITE_BASE + 'data/' + book.id + '.js');
    if (window.BOOK_DATA && window.BOOK_DATA[book.id]) return window.BOOK_DATA[book.id];
    throw new Error('no data');
  }
  async function dirChild(handle, name, create) {
    return handle.getDirectoryHandle(name, { create: !!create });
  }
  async function readTextFromSite(rel) {
    const parts = rel.split('/');
    let h = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) h = await h.getDirectoryHandle(parts[i]);
    const fh = await h.getFileHandle(parts[parts.length - 1]);
    return (await fh.getFile()).text();
  }
  async function loadBookFolder(book) {
    return JSON.parse(await readTextFromSite('data/' + book.id + '.json'));
  }
  async function ensureBookData(book) {
    if (booksData[book.id]) return booksData[book.id];
    try {
      booksData[book.id] = dirHandle ? await loadBookFolder(book) : await loadBookAdjacent(book);
    } catch (e) {
      return null;
    }
    refreshCatList();
    return booksData[book.id];
  }

  async function thumbURL(book, item) {
    const pend = pendingAssets.find(a => a.bookId === book.id && a.file === item.file);
    if (pend) return pend.url;
    if (dirHandle) {
      const key = book.id + '/' + item.thumb;
      if (!urlCache.has(key)) {
        try {
          const parts = ('images/' + book.id + '/' + item.thumb).split('/');
          let h = dirHandle;
          for (let i = 0; i < parts.length - 1; i++) h = await h.getDirectoryHandle(parts[i]);
          const fh = await h.getFileHandle(parts[parts.length - 1]);
          urlCache.set(key, URL.createObjectURL(await fh.getFile()));
        } catch (e) {
          urlCache.set(key, SITE_BASE + 'images/' + book.id + '/' + item.thumb);
        }
      }
      return urlCache.get(key);
    }
    return SITE_BASE + 'images/' + book.id + '/' + item.thumb;
  }
  async function fullURL(book, item) {
    const pend = pendingAssets.find(a => a.bookId === book.id && a.file === item.file);
    if (pend) return pend.url;
    return (await thumbURL(book, { ...item, thumb: item.file })) ;
  }

  // ---------- список учебников ----------
  function renderBookList() {
    const box = $('book-list');
    box.replaceChildren();
    (catalog?.textbooks || []).forEach(b => {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'book-item';
      btn.setAttribute('aria-current', b.id === currentId ? 'true' : 'false');
      const n = booksData[b.id]?.items.length ?? b.illustrations;
      btn.innerHTML = `
        ${b.cover ? `<img src="${dirHandle ? '' : SITE_BASE + b.cover}" alt="" data-cover="${esc(b.id)}">` : '<img alt="">'}
        <span><span class="t">${esc(b.title)}</span><br><span class="m">${esc(b.subject)} · ${esc(b.grade)}${n ? ' · ' + n + ' илл.' : ''}</span></span>
        <span class="badge ${b.status === 'planned' ? 'planned' : ''}">${b.status === 'planned' ? 'заготовка' : 'готов'}</span>`;
      btn.addEventListener('click', () => selectBook(b.id));
      box.appendChild(btn);
      if (dirHandle && b.cover) {
        thumbURL({ id: b.id }, { thumb: b.cover.replace('images/' + b.id + '/', '') })
          .then(u => { btn.querySelector('img').src = u; }).catch(() => {});
      }
    });
  }

  async function selectBook(id) {
    currentId = id; currentIdx = -1;
    const b = currentBook();
    if (!b) return;
    $('welcome').hidden = true; $('main').hidden = false;
    renderBookList();
    // форма
    $('f-title').value = b.title || ''; $('f-subject').value = b.subject || '';
    $('f-grade').value = b.grade || ''; $('f-authors').value = b.authors || '';
    $('f-year').value = b.year || ''; $('f-pages').value = b.pages || '';
    $('f-status').value = b.status || 'planned'; $('f-publisher').value = b.publisher || '';
    $('f-source').value = b.source_pdf || ''; $('f-desc').value = b.description || '';
    $('f-id').value = b.id; $('f-cover').value = b.cover || '';
    const data = await ensureBookData(b);
    $('no-data').hidden = !!data;
    $('f-count').value = data ? data.items.length : 0;
    renderGrid();
    renderBookList();
  }

  // ---------- галерея ----------
  function passesSearch(it) {
    const q = $('q').value.trim().toLowerCase();
    if (!q) return true;
    return (it.caption + ' ' + it.page + ' ' + it.paragraph + ' ' + it.section + ' ' + it.category).toLowerCase().includes(q);
  }
  async function renderGrid() {
    const grid = $('grid');
    const data = currentData(); const b = currentBook();
    grid.replaceChildren();
    $('inspector').hidden = true; currentIdx = -1;
    if (!data || !b) return;
    const frag = document.createDocumentFragment();
    data.items.forEach((it, idx) => {
      if (!passesSearch(it)) return;
      const cell = document.createElement('button');
      cell.type = 'button'; cell.className = 'cell'; cell.dataset.idx = idx;
      cell.innerHTML = `<img alt="" loading="lazy"><div class="c">${esc(it.caption)}</div><div class="p">с. ${esc(it.page)} · ${esc(it.category)}</div>`;
      cell.addEventListener('click', () => selectItem(idx));
      thumbURL(b, it).then(u => { cell.querySelector('img').src = u; });
      frag.appendChild(cell);
    });
    grid.appendChild(frag);
    if (!grid.children.length) grid.innerHTML = '<p class="empty">Ничего не нашлось по запросу.</p>';
  }
  async function selectItem(idx) {
    const data = currentData(); const b = currentBook();
    if (!data || idx < 0 || idx >= data.items.length) return;
    currentIdx = idx;
    document.querySelectorAll('.cell').forEach(c => c.setAttribute('aria-current', +c.dataset.idx === idx ? 'true' : 'false'));
    const it = data.items[idx];
    $('inspector').hidden = false;
    $('ins-img').src = await fullURL(b, it);
    $('i-caption').value = it.caption || '';
    $('i-auto').checked = !!it.caption_auto;
    $('i-page').value = it.page ?? '';
    $('i-category').value = it.category || '';
    $('i-section').value = it.section || '';
    $('i-paragraph').value = it.paragraph || '';
    $('i-file').value = it.file || '';
  }
  function refreshInspectorCell() {
    const data = currentData(); if (!data || currentIdx < 0) return;
    const it = data.items[currentIdx];
    const cell = document.querySelector(`.cell[data-idx="${currentIdx}"]`);
    if (cell) {
      cell.querySelector('.c').textContent = it.caption;
      cell.querySelector('.p').textContent = `с. ${it.page} · ${it.category}`;
    }
  }
  function refreshCatList() {
    const cats = new Set(STANDARD_CATS);
    Object.values(booksData).forEach(d => d?.items.forEach(i => i.category && cats.add(i.category)));
    $('cat-list').replaceChildren(...[...cats].map(c => { const o = document.createElement('option'); o.value = c; return o; }));
  }

  // ---------- привязка полей ----------
  function bindBookForm() {
    const map = { 'f-title': 'title', 'f-subject': 'subject', 'f-grade': 'grade', 'f-authors': 'authors',
      'f-publisher': 'publisher', 'f-source': 'source_pdf', 'f-desc': 'description' };
    Object.entries(map).forEach(([el, key]) => {
      $(el).addEventListener('input', () => {
        const b = currentBook(); if (!b) return;
        b[key] = $(el).value; setDirty(); renderBookList();
      });
    });
    $('f-year').addEventListener('input', () => { const b = currentBook(); if (b) { b.year = +$('f-year').value || null; setDirty(); } });
    $('f-pages').addEventListener('input', () => { const b = currentBook(); if (b) { b.pages = +$('f-pages').value || null; setDirty(); } });
    $('f-status').addEventListener('change', () => { const b = currentBook(); if (b) { b.status = $('f-status').value; setDirty(); renderBookList(); } });
    $('btn-up').addEventListener('click', () => moveBook(-1));
    $('btn-down').addEventListener('click', () => moveBook(1));
    $('btn-del-book').addEventListener('click', deleteBook);
    $('btn-create-data').addEventListener('click', () => {
      const b = currentBook(); if (!b) return;
      booksData[b.id] = { book_id: b.id, count: 0, items: [] };
      b.status = 'ready'; $('f-status').value = 'ready';
      if (!b.cover) b.cover = '';
      setDirty(b.id); setDirty();
      $('no-data').hidden = true; $('f-count').value = 0;
      renderGrid(); renderBookList();
    });
  }
  function moveBook(dir) {
    const list = catalog.textbooks;
    const i = list.findIndex(b => b.id === currentId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setDirty(); renderBookList();
  }
  function deleteBook() {
    const b = currentBook(); if (!b) return;
    if (!confirm(`Убрать учебник «${b.title}» из каталога?\nФайлы картинок на диске при этом не удалятся, только запись и (при сохранении в папку) файлы данных.`)) return;
    catalog.textbooks = catalog.textbooks.filter(x => x.id !== b.id);
    delete booksData[b.id];
    pendingFileDeletes.push('data/' + b.id + '.json', 'data/' + b.id + '.js');
    currentId = null; currentIdx = -1;
    $('main').hidden = true; $('welcome').hidden = false;
    setDirty(); renderBookList();
  }
  function bindInspector() {
    const apply = () => {
      const data = currentData(); if (!data || currentIdx < 0) return;
      const it = data.items[currentIdx];
      it.caption = $('i-caption').value; it.caption_auto = $('i-auto').checked;
      it.page = $('i-page').value; it.category = $('i-category').value;
      it.section = $('i-section').value; it.paragraph = $('i-paragraph').value;
      setDirty(currentId); refreshInspectorCell();
    };
    ['i-caption', 'i-page', 'i-category', 'i-section', 'i-paragraph', 'i-auto'].forEach(id =>
      $(id).addEventListener('input', apply));
    $('btn-del-img').addEventListener('click', () => {
      const data = currentData(); if (!data || currentIdx < 0) return;
      const it = data.items[currentIdx];
      if (!confirm('Удалить эту картинку из галереи учебника?')) return;
      pendingFileDeletes.push(`images/${currentId}/${it.file}`, `images/${currentId}/${it.thumb}`);
      data.items.splice(currentIdx, 1);
      setDirty(currentId); $('f-count').value = data.items.length;
      renderGrid();
    });
    $('btn-prev').addEventListener('click', () => moveItem(-1));
    $('btn-next').addEventListener('click', () => moveItem(1));
    $('q').addEventListener('input', renderGrid);
  }
  function moveItem(dir) {
    const data = currentData(); if (!data || currentIdx < 0) return;
    const j = currentIdx + dir;
    if (j < 0 || j >= data.items.length) return;
    [data.items[currentIdx], data.items[j]] = [data.items[j], data.items[currentIdx]];
    const keep = j; currentIdx = -1;
    setDirty(currentId); renderGrid().then(() => selectItem(keep));
  }

  // ---------- добавление картинки ----------
  function bindAddImage() {
    $('add-image').addEventListener('change', async e => {
      const file = e.target.files[0]; e.target.value = '';
      const data = currentData(); const b = currentBook();
      if (!file || !data || !b) { if (!data) alert('Сначала создайте галерею учебника.'); return; }
      let name = file.name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9а-яё._-]/gi, '');
      if (!/\.(jpg|jpeg|png)$/.test(name)) name += '.jpg';
      if (data.items.some(i => i.file === name)) name = Date.now() + '-' + name;
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise(r => { img.onload = r; img.src = url; });
      // превью через canvas
      const scale = Math.min(1, 520 / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * scale); cv.height = Math.round(img.naturalHeight * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const thumbBlob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
      const last = data.items[data.items.length - 1];
      const item = { file: name, thumb: 'thumbs/' + name,
        caption: name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '), caption_auto: false,
        page: last?.page ?? '', section: last?.section ?? '', paragraph: last?.paragraph ?? '',
        category: 'Иллюстрации и документы', w: img.naturalWidth, h: img.naturalHeight, kind: 'image' };
      pendingAssets.push({ bookId: b.id, file: name, blob: file, thumbBlob, url });
      data.items.push(item);
      setDirty(b.id); $('f-count').value = data.items.length;
      await renderGrid(); selectItem(data.items.length - 1);
      alert('Картинка добавлена в конец галереи. Подпись, страницу и параграф поправьте в панели справа, затем сохраните сайт.');
    });
  }

  // ---------- сохранение ----------
  function preparedCatalog() {
    // актуализируем счётчики перед записью
    catalog.textbooks.forEach(b => {
      const d = booksData[b.id];
      if (d) {
        d.items.forEach((it, i) => it.n = i + 1);
        d.count = d.items.length;
        if (b.status === 'ready') b.illustrations = d.items.length;
      }
    });
    return catalog;
  }
  const jsCatalog = cat => 'window.CATALOG = ' + JSON.stringify(cat, null, 1).replace(/<\//g, '<\\/') + ';\n';
  const jsBook = (id, d) => 'window.BOOK_DATA = window.BOOK_DATA || {};\nwindow.BOOK_DATA[' + JSON.stringify(id) + '] = ' +
    JSON.stringify(d, null, 1).replace(/<\//g, '<\\/') + ';\n';

  async function writeToSite(rel, content) {
    const parts = rel.split('/');
    let h = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) h = await h.getDirectoryHandle(parts[i], { create: true });
    const fh = await h.getFileHandle(parts[parts.length - 1], { create: true });
    const w = await fh.createWritable();
    await w.write(content); await w.close();
  }
  async function deleteFromSite(rel) {
    const parts = rel.split('/');
    let h = dirHandle;
    for (let i = 0; i < parts.length - 1; i++) h = await h.getDirectoryHandle(parts[i]);
    await h.removeEntry(parts[parts.length - 1]);
  }
  async function saveToFolder() {
    if (!dirHandle) return;
    try {
      if (dirHandle.requestPermission) await dirHandle.requestPermission({ mode: 'readwrite' });
      const cat = preparedCatalog();
      await writeToSite('data/catalog.json', JSON.stringify(cat, null, 2));
      await writeToSite('data/catalog.js', jsCatalog(cat));
      for (const b of cat.textbooks) {
        const d = booksData[b.id];
        if (!d) continue;
        await writeToSite('data/' + b.id + '.json', JSON.stringify(d, null, 1));
        await writeToSite('data/' + b.id + '.js', jsBook(b.id, d));
      }
      for (const a of pendingAssets) {
        await writeToSite(`images/${a.bookId}/${a.file}`, a.blob);
        await writeToSite(`images/${a.bookId}/thumbs/${a.file}`, a.thumbBlob);
      }
      for (const rel of pendingFileDeletes) { try { await deleteFromSite(rel); } catch (e) {} }
      pendingAssets = []; pendingFileDeletes = []; dirtyBooks.clear(); catalogDirty = false;
      updateSaveState();
      alert('Сохранено в папку сайта. Обновите страницу сайта — изменения уже там.');
    } catch (err) {
      console.error(err);
      alert('Не удалось записать в папку: ' + err.message + '\nМожно воспользоваться кнопкой «Скачать изменённые файлы».');
    }
  }
  function download(name, content, type) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function downloadChanged() {
    const cat = preparedCatalog();
    const jobs = [
      () => download('catalog.json', JSON.stringify(cat, null, 2)),
      () => download('catalog.js', jsCatalog(cat), 'text/javascript'),
    ];
    dirtyBooks.forEach(id => {
      const d = booksData[id]; if (!d) return;
      jobs.push(() => download(id + '.json', JSON.stringify(d, null, 1)));
      jobs.push(() => download(id + '.js', jsBook(id, d), 'text/javascript'));
    });
    pendingAssets.forEach(a => {
      jobs.push(() => download(a.file, a.blob));
      jobs.push(() => download('thumb-' + a.file, a.thumbBlob));
    });
    for (const j of jobs) { j(); await new Promise(r => setTimeout(r, 350)); }
    alert('Файлы скачаны.\n\n• catalog.json, catalog.js и <учебник>.json / <учебник>.js — положите в папку data/ корня сайта (заменив старые).\n' +
      (pendingAssets.length ? '• Новые картинки — в images/<id учебника>/, их превью (thumb-…) — в images/<id>/thumbs/, убрав из имени префикс thumb-.\n' : '') +
      'После этого обновите страницу сайта.');
  }

  // ---------- открытие папки сайта ----------
  async function openFolder() {
    if (!window.showDirectoryPicker) {
      alert('Этот браузер не умеет записывать в папку напрямую. Редактор уже загрузил данные сайта, а сохранять можно кнопкой «Скачать изменённые файлы». Для прямой записи откройте редактор в Chrome или Edge.');
      return;
    }
    try {
      dirHandle = await window.showDirectoryPicker();
      const text = await readTextFromSite('data/catalog.json').catch(() => null);
      if (!text) { alert('В выбранной папке нет data/catalog.json. Выберите корень сайта (или репозитория hist).'); dirHandle = null; return; }
      catalog = JSON.parse(text);
      booksData = {}; currentId = null;
      catalogDirty = false; dirtyBooks.clear();
      $('btn-save-folder').disabled = false;
      renderBookList();
      const first = catalog.textbooks.find(b => b.status === 'ready') || catalog.textbooks[0];
      if (first) selectBook(first.id);
      updateSaveState();
    } catch (e) { /* пользователь отменил выбор */ }
  }

  // ---------- старт ----------
  function init() {
    bindBookForm(); bindInspector(); bindAddImage();
    $('btn-folder').addEventListener('click', openFolder);
    $('btn-save-folder').addEventListener('click', saveToFolder);
    $('btn-download').addEventListener('click', downloadChanged);
    $('btn-add-book').addEventListener('click', () => {
      if (!catalog) catalog = { textbooks: [] };
      const id = 'book-' + Date.now().toString().slice(-6);
      catalog.textbooks.push({ id, title: 'Новый учебник', subject: '', grade: '', authors: '', year: null,
        publisher: '', language: 'Русский', pages: null, illustrations: 0, cover: '', data: 'data/' + id + '.json',
        source_pdf: '', status: 'planned', description: '' });
      setDirty(); renderBookList(); selectBook(id);
      $('f-title').focus(); $('f-title').select();
    });
    updateSaveState();

    if (window.CATALOG) {
      catalog = window.CATALOG;
      $('save-state').textContent = 'Все изменения сохранены';
      renderBookList();
      const first = catalog.textbooks.find(b => b.status === 'ready') || catalog.textbooks[0];
      if (first) selectBook(first.id);
    } else {
      $('save-state').textContent = 'Сайт рядом не найден — откройте папку сайта';
    }
  }
  init();
})();
