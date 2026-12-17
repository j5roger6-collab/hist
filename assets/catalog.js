// Каталог учебников: берёт лёгкий data/catalog.js (подключён через <script>),
// поэтому страница работает и без сервера, просто с диска (file://).
// Галереи учебников здесь НЕ загружаются — они открываются на book.html.
(function () {
  const box = document.getElementById('catalog');
  const q = document.getElementById('q');
  const empty = document.getElementById('empty');
  let books = [];

  function card(b) {
    const el = document.createElement('article');
    if (b.status === 'planned') {
      el.className = 'book-card planned';
      el.innerHTML = `
        <div class="cover" aria-hidden="true">＋</div>
        <div class="pad">
          <h2>${b.title}</h2>
          <div class="tags"><span class="tag">заготовка</span></div>
          <p>${b.description}</p>
          <p class="muted go">Появится, когда добавим этот учебник.</p>
        </div>`;
      return el;
    }
    el.className = 'book-card';
    el.innerHTML = `
      <img class="cover" src="${b.cover}" alt="Обложка: ${b.title}" loading="lazy">
      <div class="pad">
        <h2>${b.title}</h2>
        <div class="tags">
          <span class="tag">${b.subject}</span><span class="tag">${b.grade}</span>
          ${b.year ? `<span class="tag">${b.year}</span>` : ''}
          ${b.illustrations ? `<span class="tag">${b.illustrations} иллюстраций</span>` : ''}
        </div>
        <p>${b.description}</p>
        <p class="muted">${b.authors}${b.publisher ? ' · ' + b.publisher : ''}</p>
        <p class="go"><a class="btn" href="book.html?id=${encodeURIComponent(b.id)}">Открыть картинки →</a></p>
      </div>`;
    return el;
  }

  function render() {
    const needle = q.value.trim().toLowerCase();
    const list = books.filter(b =>
      !needle || (b.title + ' ' + b.subject + ' ' + b.grade + ' ' + (b.authors || '')).toLowerCase().includes(needle));
    box.replaceChildren(...list.map(card));
    empty.hidden = list.length > 0;
  }

  function start(data) {
    books = data.textbooks;
    render();
  }
  if (window.CATALOG) {
    start(window.CATALOG); // обычный путь: сайт открыт с диска или с сервера
  } else {
    // запасной путь, если data/catalog.js не подключился
    fetch('data/catalog.json').then(r => r.json()).then(start)
      .catch(() => { box.innerHTML = '<p class="empty">Не удалось загрузить каталог: не найден файл data/catalog.js рядом с index.html. Не перемещайте index.html отдельно от папок data, assets и images.</p>'; });
  }

  q.addEventListener('input', render);
})();
