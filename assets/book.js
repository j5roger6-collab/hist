// Галерея одного учебника: загружает только ЕГО файл данных (data/<id>.js, через <script>)
// и только превью картинок; оригиналы — лишь при открытии в просмотрщике.
// Без fetch — поэтому работает и без сервера, просто с диска.
(function () {
  const $ = id => document.getElementById(id);
  const id = new URLSearchParams(location.search).get('id') || 'history-bel-9';
  const gallery = $('gallery');
  let book = null, items = [], shown = [];

  const shortSection = s => {
    if (!s) return 'Начало книги';
    if (/форзац/i.test(s)) return 'Форзацы';
    const m = s.match(/РАЗДЕЛ\s+[IVX]+/i);
    return m ? m[0].replace(/\s+/g, ' ') : (s.length > 60 ? s.slice(0, 60) + '…' : s);
  };
  const imgBase = () => `images/${book.id}/`;

  function currentFiltered() {
    const needle = $('q').value.trim().toLowerCase();
    if (!needle) return items;
    return items.filter(it =>
      (it.caption + ' ' + it.paragraph + ' ' + it.section + ' ' + it.category + ' с. ' + it.page).toLowerCase().includes(needle));
  }

  function card(it) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'card';
    b.innerHTML = `
      <img src="${imgBase()}${it.thumb}" alt="${it.caption.replace(/"/g, '&quot;')}" loading="lazy" width="${it.w}" height="${it.h}">
      <span class="cap">${it.caption}${it.caption_auto ? '<span class="auto">нет подписи в книге</span>' : ''}</span>
      <span class="meta">
        <span class="pill">с. ${it.page}</span>
        <span class="pill cat">${it.category}</span>
        ${it.paragraph ? `<span class="pill">${it.paragraph.split('.')[0]}.</span>` : ''}
      </span>`;
    b.addEventListener('click', () => openLB(shown.indexOf(it)));
    return b;
  }

  function render() {
    shown = currentFiltered();
    const frag = document.createDocumentFragment();
    let lastGroup = null;
    const noFilters = !$('q').value.trim(); // без запроса картинки идут с заголовками параграфов
    shown.forEach(it => {
      const group = it.paragraph || shortSection(it.section);
      if (noFilters && group !== lastGroup) {
        lastGroup = group;
        const h = document.createElement('div');
        h.className = 'group-title';
        h.innerHTML = `<div class="sec">${shortSection(it.section)}</div><h2>${group}</h2>`;
        frag.appendChild(h);
      }
      frag.appendChild(card(it));
    });
    gallery.replaceChildren(frag);
    $('empty').hidden = shown.length > 0;
    $('counter').textContent = `Показано ${shown.length} из ${items.length} иллюстраций`;
  }

  // ---------- просмотрщик ----------
  let idx = 0;
  function openLB(i) {
    if (i < 0 || i >= shown.length) return;
    idx = i;
    const it = shown[i];
    $('lb-img').src = imgBase() + it.file;
    $('lb-img').alt = it.caption;
    $('lb-cap').textContent = it.caption;
    $('lb-meta').textContent =
      `Страница учебника: ${it.page} · ${shortSection(it.section)}${it.paragraph ? ' · ' + it.paragraph : ''} · ${it.category} · ${it.w}×${it.h}px`;
    $('lb-open').href = imgBase() + it.file;
    $('lb-pos').textContent = `${i + 1} / ${shown.length}`;
    $('lightbox').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function closeLB() { $('lightbox').hidden = true; document.body.style.overflow = ''; $('lb-img').src = ''; }
  $('lb-close').addEventListener('click', closeLB);
  $('lb-prev').addEventListener('click', () => openLB((idx - 1 + shown.length) % shown.length));
  $('lb-next').addEventListener('click', () => openLB((idx + 1) % shown.length));
  $('lightbox').addEventListener('click', e => { if (e.target === $('lightbox')) closeLB(); });
  addEventListener('keydown', e => {
    if ($('lightbox').hidden) return;
    if (e.key === 'Escape') closeLB();
    if (e.key === 'ArrowLeft') $('lb-prev').click();
    if (e.key === 'ArrowRight') $('lb-next').click();
  });

  // ---------- загрузка ----------
  // Без fetch: каталог уже подключён через <script src="data/catalog.js">,
  // а данные учебника подгружаем таким же <script> — так работает и с диска (file://).
  function loadBookData(book) {
    return new Promise((resolve, reject) => {
      if (window.BOOK_DATA && window.BOOK_DATA[book.id]) return resolve(window.BOOK_DATA[book.id]);
      const s = document.createElement('script');
      s.src = 'data/' + book.id + '.js';
      s.onload = () => (window.BOOK_DATA && window.BOOK_DATA[book.id])
        ? resolve(window.BOOK_DATA[book.id]) : reject(new Error('нет данных ' + book.id));
      s.onerror = () => reject(new Error('не найден data/' + book.id + '.js'));
      document.head.appendChild(s);
    });
  }
  const catPromise = window.CATALOG
    ? Promise.resolve(window.CATALOG)
    : fetch('data/catalog.json').then(r => r.json()); // запасной путь для серверного размещения
  catPromise.then(cat => {
    book = cat.textbooks.find(b => b.id === id) || cat.textbooks.find(b => b.status === 'ready');
    document.title = book.title + ' — иллюстрации';
    $('book-title').textContent = book.title;
    $('crumbs').textContent = `${book.subject} · ${book.grade}`;
    $('book-meta').textContent = [book.authors, book.publisher, book.year].filter(Boolean).join(' · ');
    $('book-desc').textContent = book.description;
    $('book-links').innerHTML = book.source_pdf
      ? `<a href="${book.source_pdf}" target="_blank" rel="noopener">Исходный PDF учебника ↗</a>` : '';
    if (book.cover) { const c = $('cover'); c.src = book.cover; c.alt = 'Обложка: ' + book.title; c.hidden = false; }
    $('foot-note').textContent =
      `Источник: ${book.title} (${book.authors}, ${book.year}). Картинки извлечены из PDF; подписи и номера страниц — из учебника.`;

    return loadBookData(book);
  }).then(data => {
    items = data.items;
    $('q').addEventListener('input', render);
    render();
  }).catch(err => {
    $('book-title').textContent = 'Не удалось загрузить учебник';
    $('book-desc').textContent = 'Проверьте, что book.html лежит рядом с папками data, assets и images, а не перемещён отдельно от них.';
    console.error(err);
  });
})();
