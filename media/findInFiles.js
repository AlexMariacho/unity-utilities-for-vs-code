(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const TYPING_DELAY_MS = 150;
  const PREVIEW_DELAY_MS = 60;
  const query = $('query');
  const list = $('list');
  const toggles = ['matchCase', 'wholeWord', 'regex'];
  let scope = 'solution';
  let searchId = 0;
  let selected = -1;
  let searchTimer;
  let previewTimer;

  const pressed = (id) => $(id).getAttribute('aria-pressed') === 'true';
  const setPressed = (id, on) => $(id).setAttribute('aria-pressed', String(on));

  function updateControls() {
    for (const b of document.querySelectorAll('.scope')) b.setAttribute('aria-checked', String(b.dataset.scope === scope));
    $('directoryRow').hidden = scope !== 'directory';
    $('scopeKind').hidden = scope !== 'scope';
    $('projectName').hidden = scope !== 'project';
    $('nonSolutionLabel').hidden = scope !== 'solution';
    $('mask').disabled = !$('maskOn').checked;
  }

  function search() {
    clearTimeout(searchTimer);
    searchId = Date.now() > searchId ? Date.now() : searchId + 1;
    vscode.postMessage({
      type: 'search',
      id: searchId,
      request: {
        query: query.value,
        matchCase: pressed('matchCase'),
        wholeWord: pressed('wholeWord'),
        regex: pressed('regex'),
        scope: scope === 'scope' ? $('scopeKind').value : scope,
        directory: $('directory').value,
        mask: $('maskOn').checked ? $('mask').value : '',
        includeNonSolution: $('nonSolution').checked,
      },
    });
  }

  function searchSoon() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(search, TYPING_DELAY_MS);
  }

  /** Appends `text` with [start, end) marked. */
  function appendMarked(parent, text, start, end) {
    const mark = document.createElement('mark');
    mark.textContent = text.slice(start, end);
    parent.append(text.slice(0, start), mark, text.slice(end));
  }

  function select(index, scroll) {
    if (!list.children.length) return;
    index = Math.max(0, Math.min(list.children.length - 1, index));
    list.children[selected]?.setAttribute('aria-selected', 'false');
    selected = index;
    const row = list.children[index];
    row.setAttribute('aria-selected', 'true');
    if (scroll) row.scrollIntoView({ block: 'nearest' });
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => vscode.postMessage({ type: 'preview', index }), PREVIEW_DELAY_MS);
  }

  function open(index) {
    if (index >= 0 && index < list.children.length) vscode.postMessage({ type: 'open', index });
  }

  function showMessage(text) {
    $('empty').textContent = text;
    $('empty').hidden = !text;
  }

  function showResults(message) {
    query.classList.remove('invalid');
    const rows = document.createDocumentFragment();
    message.rows.forEach((r, index) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role', 'option');
      row.dataset.index = String(index);
      const text = document.createElement('span');
      text.className = 'text';
      appendMarked(text, r.text, r.start, r.end);
      const place = document.createElement('span');
      place.className = 'place';
      place.textContent = `${r.file} ${r.line}`;
      place.title = `${r.folder}/${r.file}`;
      row.append(text, place);
      rows.append(row);
    });
    list.replaceChildren(rows);
    list.scrollTop = 0;
    selected = -1;
    $('summary').textContent = message.matches ? `${message.matches}${message.truncated ? '+' : ''} matches in ${message.files}${message.truncated ? '+' : ''} files` : '';
    showMessage(message.rows.length ? '' : query.value ? 'Nothing found' : 'Type search query to find in files');
    $('preview').hidden = !message.rows.length;
    $('openInView').disabled = !message.rows.length;
    select(0, false);
  }

  function showPreview(message) {
    if (message.index !== selected) return;
    $('previewPath').textContent = message.path;
    const lines = message.lines.map((text, k) => {
      const line = document.createElement('div');
      const number = document.createElement('span');
      number.className = 'number';
      number.textContent = String(message.first + k);
      line.append(number);
      if (message.first + k === message.target) {
        line.className = 'target';
        appendMarked(line, text, message.start, message.end);
      } else line.append(text || ' ');
      return line;
    });
    $('code').replaceChildren(...lines);
    const target = $('code').querySelector('.target');
    if (target) $('code').scrollTop = target.offsetTop - $('code').offsetTop - $('code').clientHeight / 2;
  }

  window.addEventListener('message', ({ data }) => {
    switch (data.type) {
      case 'init': {
        const r = data.request;
        query.value = r.query;
        for (const t of toggles) setPressed(t, r[t]);
        if (r.scope === 'openFiles' || r.scope === 'currentFile') {
          scope = 'scope';
          $('scopeKind').value = r.scope;
        } else scope = r.scope;
        $('maskOn').checked = !!r.mask;
        if (r.mask) $('mask').value = r.mask;
        $('nonSolution').checked = r.includeNonSolution;
        $('directory').value = r.directory || '';
        $('projectName').textContent = data.projectName || 'No assembly: open a script first';
        setPressed('pin', data.pinned);
        updateControls();
        window.focus();
        query.focus();
        query.select();
        search();
        break;
      }
      case 'results':
        if (data.id === searchId) showResults(data);
        break;
      case 'error':
        if (data.id !== searchId) break;
        showResults({ rows: [], matches: 0 });
        query.classList.add('invalid');
        showMessage(data.message);
        break;
      case 'preview':
        showPreview(data);
        break;
      case 'directory':
        $('directory').value = data.directory;
        search();
    }
  });

  function setScope(value) {
    scope = value;
    updateControls();
    search();
  }
  function toggle(id) {
    setPressed(id, !pressed(id));
    search();
  }

  query.addEventListener('input', searchSoon);
  $('mask').addEventListener('input', searchSoon);
  $('directory').addEventListener('input', searchSoon);
  $('maskOn').addEventListener('change', () => { updateControls(); search(); });
  $('nonSolution').addEventListener('change', search);
  $('scopeKind').addEventListener('change', search);
  for (const t of toggles) $(t).addEventListener('click', () => toggle(t));
  for (const b of document.querySelectorAll('.scope')) b.addEventListener('click', () => setScope(b.dataset.scope));
  $('browse').addEventListener('click', () => vscode.postMessage({ type: 'browse' }));
  $('openInView').addEventListener('click', () => vscode.postMessage({ type: 'openInView' }));
  $('pin').addEventListener('click', () => {
    setPressed('pin', !pressed('pin'));
    vscode.postMessage({ type: 'pin', pinned: pressed('pin') });
  });
  const indexOf = (target) => Number(target.closest('.row')?.dataset.index ?? -1);
  list.addEventListener('click', (e) => { if (indexOf(e.target) >= 0) select(indexOf(e.target), false); });
  list.addEventListener('dblclick', (e) => open(indexOf(e.target)));

  window.addEventListener('keydown', (e) => {
    const alt = e.altKey && !e.ctrlKey && !e.metaKey;
    const altAction = {
      KeyC: () => toggle('matchCase'), KeyW: () => toggle('wholeWord'), KeyX: () => toggle('regex'),
      KeyU: () => setScope('solution'), KeyP: () => setScope('project'), KeyD: () => setScope('directory'), KeyS: () => setScope('scope'),
    }[e.code];
    if (alt && altAction) altAction();
    else if (e.key === 'Escape') vscode.postMessage({ type: 'close' });
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) vscode.postMessage({ type: 'openInView' });
    else if (e.key === 'Enter' && (e.target === query || e.target === list || e.target === document.body)) open(selected);
    else if (e.target.tagName === 'SELECT' || e.target === $('mask')) return;
    else if (e.key === 'ArrowDown') select(selected + 1, true);
    else if (e.key === 'ArrowUp') select(selected - 1, true);
    else if (e.key === 'PageDown') select(selected + 15, true);
    else if (e.key === 'PageUp') select(selected - 15, true);
    else return;
    e.preventDefault();
  });

  // The editor focuses the page, not a field in it.
  window.addEventListener('focus', () => { if (document.activeElement === document.body) query.focus(); });

  updateControls();
  $('preview').hidden = true;
  $('openInView').disabled = true;
  vscode.postMessage({ type: 'ready' });
})();
