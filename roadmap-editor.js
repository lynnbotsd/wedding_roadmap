(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const page = $('.page');
  const calendar = $('.calendar');
  const toggle = $('#toggle-editor');
  const tools = $('#editor-tools');
  const status = $('#editor-status');
  const undo = $('#undo-edit');
  const syncStatus = $('#sync-status');
  const moveDialog = $('#move-task-dialog');
  const moveList = $('#move-task-list');
  const movePosition = $('#move-task-position');
  const draftKey = 'wedding-roadmap:draft:v1';
  const rows = new Map();
  const lists = new Map();
  const originals = new Map();
  let published = [];
  let baseline = [];
  let draft = [];
  let sharedRevision = -1;
  let saving = false;
  let loading = false;
  let drag = null;
  let dropCard = null;
  let dropLine = null;
  let editing = null;
  let moving = null;

  const slug = (text) => text.toLowerCase().normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  const monthTitle = (card) => `${$('.month-name', card).textContent} ${$('.month-year', card).textContent}`;
  const active = () => page.hasAttribute('data-editing');

  function readStorage(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  function writeStorage(key, value) {
    try { localStorage.setItem(key, value); return true; } catch { return false; }
  }

  const glyphs = {
    move: '<circle cx="6" cy="3" r="1"/><circle cx="10" cy="3" r="1"/><circle cx="6" cy="8" r="1"/><circle cx="10" cy="8" r="1"/><circle cx="6" cy="13" r="1"/><circle cx="10" cy="13" r="1"/>',
    edit: '<path d="m3 13 1-4 7-7 3 3-7 7-4 1Zm7-10 3 3"/>',
    delete: '<path d="M3 4h10M6 4V2h4v2m-6 0 1 10h6l1-10M7 7v4m2-4v4"/>',
  };

  function makeButton(action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'task-action';
    button.dataset.action = action;
    button.innerHTML = `<svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${glyphs[action]}</svg>`;
    if (action === 'move') button.draggable = true;
    return button;
  }

  function setLabel(row, text) {
    row.label.textContent = text;
    for (const button of row.actions.children) {
      const action = button.dataset.action;
      const hint = { move: 'Drag or click to move', edit: 'Edit', delete: 'Delete' }[action];
      button.title = `${hint}: ${text}`;
      button.setAttribute('aria-label', button.title);
    }
    if (!row.static) row.dot.setAttribute('aria-label', `Completed: ${text}`);
  }

  function registerList(element, id, kind, parent = null) {
    if (!element) return;
    element.dataset.listId = id;
    lists.set(id, { element, kind, parent });
    const items = [...element.children];
    originals.set(element, items);
    for (const item of items) {
      const group = item.classList.contains('task-group');
      const task = group ? $('.task-item', item) : item;
      const name = task.textContent.trim();
      const stem = `${id}/${slug(name)}`;
      let taskId = stem;
      for (let index = 2; rows.has(taskId); index++) taskId = `${stem}/${index}`;
      item.dataset.rowId = taskId;
      task.dataset.taskId = taskId;

      const dot = $('.task-dot', task);
      const label = document.createElement('span');
      label.className = 'task-label';
      const actions = document.createElement('span');
      actions.className = 'task-actions';
      actions.append(...Object.keys(glyphs).map(makeButton));
      for (const node of [...task.childNodes]) {
        if (node.nodeType === Node.TEXT_NODE) node.remove();
      }
      task.append(label, actions);
      const row = { id: taskId, element: item, task, dot, label, actions, name, group, static: kind === 'history' };
      rows.set(taskId, row);
      if (row.static) dot.classList.add('static-dot');
      setLabel(row, name);
      if (!row.static) bindCheckmark(row);
      if (group) registerList($('.subtask-list', item), `${taskId}/subtasks`, 'subtasks', row);
    }
  }

  function setChecked(row, checked) {
    row.dot.classList.toggle('checked', checked);
    row.task.classList.toggle('done', checked);
    row.dot.setAttribute('aria-checked', String(checked));
  }

  function bindCheckmark(row) {
    row.defaultChecked = row.dot.classList.contains('checked');
    const saved = readStorage(`wedding-roadmap:checked:${row.id}`);
    const legacy = readStorage(`task:${row.name}`);
    row.legacyChecked = saved === 'done' || saved === 'open' ? saved === 'done' :
      legacy === 'done' ? true : row.defaultChecked;
    row.dot.tabIndex = 0;
    row.dot.setAttribute('role', 'checkbox');
    setChecked(row, row.legacyChecked);
    row.dot.addEventListener('click', () => {
      if (saving || toggle.hidden) return;
      if (!active()) {
        announceSync('');
        setEditing(true);
      }
      const checked = !row.dot.classList.contains('checked');
      addEdit({ type: 'check', task: row.id, checked }, checked ? 'Task checked off.' : 'Task reopened.');
    });
    row.dot.addEventListener('keydown', (event) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      row.dot.click();
    });
  }

  for (const card of all('.month-card:not(.wedding-card)', calendar)) {
    const id = `month/${slug(monthTitle(card))}`;
    registerList($('.task-list', card), id, 'month');
    registerList($('.task-list-bottom', card), `${id}/dress-shopping`, 'history');
  }

  function filter(view = page.dataset.view || 'combined') {
    page.dataset.view = view;
    for (const row of rows.values()) {
      const owner = row.task.dataset.owner;
      row.task.classList.toggle('hidden', view !== 'combined' && owner !== view && owner !== 'both');
    }
    for (const row of rows.values()) {
      if (row.group) row.element.hidden = row.task.classList.contains('hidden') &&
        !$('.subtask-list .task-item:not(.hidden)', row.element);
    }
    for (const section of all('.task-list-bottom', calendar)) {
      section.classList.toggle('hidden', !$('.task-item:not(.hidden)', section));
    }
    for (const button of all('.toggle-btn', page)) {
      const selected = button.dataset.view === view;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  }

  for (const button of all('.toggle-btn', page)) {
    button.addEventListener('click', () => { finishEdit(false); filter(button.dataset.view); });
  }

  function isEdit(edit) {
    return edit && typeof edit.key === 'string' && edit.key.length > 0 && edit.key.length <= 100 &&
      typeof edit.task === 'string' && edit.task.length <= 512 && (
      edit.type === 'delete' ||
        (edit.type === 'check' && typeof edit.checked === 'boolean') ||
      (edit.type === 'rename' && typeof edit.text === 'string' && edit.text.trim().length > 0 && edit.text.length <= 250) ||
      (edit.type === 'move' && typeof edit.list === 'string' && edit.list.length <= 512 &&
        (edit.before === null || (typeof edit.before === 'string' && edit.before.length <= 512)))
    );
  }

  function readEdits(payload) {
    if (payload?.version !== 1 || !Array.isArray(payload.edits) || !payload.edits.every(isEdit)) {
      throw new Error('Invalid roadmap updates');
    }
    return payload.edits;
  }

  function canMove(row, list) {
    return list && page.contains(list.element) && !row.element.contains(list.element) &&
      (!row.group || list.kind === 'month') && (list.kind !== 'history' || row.static) &&
      (list.kind !== 'subtasks' || !row.static);
  }

  function applyEdit(edit) {
    const row = rows.get(edit.task);
    if (!row || !page.contains(row.element)) return;
    if (edit.type === 'rename') setLabel(row, edit.text);
    if (edit.type === 'check' && !row.static) setChecked(row, edit.checked);
    if (edit.type === 'delete') row.element.remove();
    if (edit.type === 'move') {
      const list = lists.get(edit.list);
      if (!canMove(row, list)) return;
      const before = rows.get(edit.before)?.element;
      list.element.insertBefore(row.element, before?.parentElement === list.element ? before : null);
    }
  }

  // Older local checkmarks can be imported on Done editing, but never replace
  // a checkmark this task already has in the shared history or the current draft.
  function pendingLegacyChecks() {
    const overridden = new Set([...published, ...draft].filter((edit) => edit.type === 'check').map((edit) => edit.task));
    return [...rows.values()].filter((row) => !row.static && row.legacyChecked !== row.defaultChecked && !overridden.has(row.id));
  }

  function updateTools(note = '') {
    undo.disabled = saving || !draft.length;
    const count = draft.length + pendingLegacyChecks().length;
    const message = count
      ? `${count} ${count === 1 ? 'change' : 'changes'} to sync when you click Done editing.`
      : 'Done editing saves your changes to the shared roadmap.';
    status.textContent = [note, saving ? 'Syncing your changes…' : message].filter(Boolean).join(' ');
  }

  function render(note) {
    for (const [list, items] of originals) list.replaceChildren(...items);
    for (const row of rows.values()) {
      setLabel(row, row.name);
      if (!row.static) setChecked(row, row.legacyChecked);
    }
    for (const edit of [...published, ...draft]) applyEdit(edit);
    filter();
    updateTools(note);
  }

  function saveDraft() {
    return writeStorage(draftKey, JSON.stringify({ version: 1, edits: draft }));
  }

  function keyedEdit(edit) {
    const key = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    return { key, ...edit };
  }

  function addEdit(edit, note) {
    draft.push(keyedEdit(edit));
    applyEdit(edit);
    filter();
    const stored = saveDraft();
    updateTools(stored ? note : `${note} Browser storage failed; keep this tab open until you sync.`);
  }

  function finishEdit(save) {
    if (!editing) return;
    const { row, input } = editing;
    editing = null;
    const text = input.value.trim();
    input.remove();
    row.label.hidden = false;
    if (save && text && text !== row.label.textContent) addEdit({ type: 'rename', task: row.id, text }, 'Task renamed.');
  }

  function startEdit(row) {
    if (!row || editing?.row === row) return;
    finishEdit(false);
    const input = document.createElement('input');
    input.className = 'task-edit-input';
    input.setAttribute('aria-label', 'Task name');
    input.enterKeyHint = 'done';
    input.value = row.label.textContent;
    input.maxLength = 250;
    row.label.hidden = true;
    row.label.after(input);
    editing = { row, input };
    input.addEventListener('keydown', (event) => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      if (event.key === 'Enter' && !input.value.trim()) {
        input.setCustomValidity('Enter a task name or press Esc to cancel.');
        input.reportValidity();
        return;
      }
      finishEdit(event.key === 'Enter');
      $('[data-action="edit"]', row.actions).focus({ preventScroll: true });
    });
    input.addEventListener('input', () => input.setCustomValidity(''));
    input.focus();
    input.select();
  }

  function moveRow(row, listId, before) {
    const list = lists.get(listId);
    if (!canMove(row, list) || before === row.id) return false;
    if (row.element.parentElement === list.element && (row.element.nextElementSibling?.dataset.rowId || null) === before) return false;
    addEdit({ type: 'move', task: row.id, list: listId, before }, `Task moved to ${monthTitle(list.element.closest('.month-card'))}.`);
    return true;
  }

  function refreshPositions() {
    const list = lists.get(moveList.value);
    const siblings = [...list.element.children].filter((item) => item !== moving.element && !item.hidden && !item.classList.contains('hidden'));
    movePosition.replaceChildren(...siblings.map((item) => new Option(`Before ${rows.get(item.dataset.rowId).label.textContent}`, item.dataset.rowId)), new Option('End of list', ''));
    const next = moving.element.parentElement === list.element
      ? [...list.element.children].slice([...list.element.children].indexOf(moving.element) + 1).find((item) => siblings.includes(item))
      : null;
    movePosition.value = next?.dataset.rowId || '';
  }

  function openMove(row) {
    finishEdit(false);
    moving = row;
    moveList.replaceChildren(...[...lists].filter(([, list]) => canMove(row, list)).map(([id, list]) => {
      const month = monthTitle(list.element.closest('.month-card'));
      const suffix = list.parent ? ` › ${list.parent.label.textContent}` : list.kind === 'history' ? ' › Dress shopping' : '';
      return new Option(`${month}${suffix}`, id);
    }));
    moveList.value = row.element.parentElement.dataset.listId;
    refreshPositions();
    moveDialog.showModal();
  }

  moveList.addEventListener('change', refreshPositions);
  moveDialog.addEventListener('close', () => { moving = null; });
  $('#move-task-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (moving) moveRow(moving, moveList.value, movePosition.value || null);
    moveDialog.close();
  });

  calendar.addEventListener('dblclick', (event) => {
    if (active() && !saving && event.target.closest('.task-label')) startEdit(rows.get(event.target.closest('[data-task-id]').dataset.taskId));
  });
  calendar.addEventListener('click', (event) => {
    const button = event.target.closest('.task-action');
    if (!active() || saving || !button) return;
    const row = rows.get(button.closest('[data-task-id]').dataset.taskId);
    if (button.dataset.action === 'edit') startEdit(row);
    if (button.dataset.action === 'move') openMove(row);
    if (button.dataset.action === 'delete') {
      finishEdit(false);
      addEdit({ type: 'delete', task: row.id }, row.group ? 'Task and subtasks deleted. Use Undo last edit to restore them.' : 'Task deleted. Use Undo last edit to restore it.');
    }
  });

  function clearDrop() {
    dropCard?.classList.remove('drop-target-card');
    dropLine?.classList.remove('drop-before', 'drop-after');
    dropCard = null;
    dropLine = null;
  }

  function endDrag() {
    clearDrop();
    drag?.element.classList.remove('is-dragging');
    drag = null;
  }

  function dropLocation(event) {
    const card = event.target.closest('.month-card:not(.wedding-card)');
    if (!card) return null;
    let element = event.target.closest('[data-list-id]') || $('.task-list', card);
    if (!canMove(drag, lists.get(element.dataset.listId))) element = $('.task-list', card);
    if (!canMove(drag, lists.get(element.dataset.listId))) return null;
    let target = event.target.closest('[data-row-id]');
    while (target && target.parentElement !== element) target = target.parentElement.closest('[data-row-id]');
    const before = target && event.clientY < (target.getBoundingClientRect().top + target.getBoundingClientRect().bottom) / 2;
    const anchor = before ? target : target?.nextElementSibling;
    return { card, element, target, before, id: anchor?.dataset.rowId || null };
  }

  calendar.addEventListener('dragstart', (event) => {
    const grip = event.target.closest('.task-action[data-action="move"]');
    if (!active() || saving || !grip) return;
    finishEdit(false);
    drag = rows.get(grip.closest('[data-task-id]').dataset.taskId);
    drag.element.classList.add('is-dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', drag.label.textContent);
    event.dataTransfer.setDragImage(drag.element, 12, 12);
  });
  calendar.addEventListener('dragover', (event) => {
    if (!drag) return;
    const destination = dropLocation(event);
    clearDrop();
    if (!destination) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    dropCard = destination.card;
    dropCard.classList.add('drop-target-card');
    dropLine = destination.target;
    dropLine?.classList.add(destination.before ? 'drop-before' : 'drop-after');
  });
  calendar.addEventListener('drop', (event) => {
    if (!drag) return;
    event.preventDefault();
    const destination = dropLocation(event);
    if (destination) moveRow(drag, destination.element.dataset.listId, destination.id);
    endDrag();
  });
  calendar.addEventListener('dragleave', (event) => {
    if (!calendar.contains(event.relatedTarget)) clearDrop();
  });
  calendar.addEventListener('dragend', endDrag);

  function setEditing(enabled) {
    endDrag();
    page.toggleAttribute('data-editing', enabled);
    toggle.setAttribute('aria-expanded', String(enabled));
    toggle.textContent = enabled ? 'Done editing' : 'Edit roadmap';
    tools.hidden = !enabled;
  }

  function announceSync(message) {
    syncStatus.hidden = !message;
    syncStatus.textContent = message;
  }

  toggle.addEventListener('click', async () => {
    if (!active()) {
      announceSync('');
      setEditing(true);
      updateTools();
      return;
    }
    if (saving) return;
    if (editing && !editing.input.value.trim()) {
      editing.input.setCustomValidity('Enter a task name or press Esc to cancel.');
      editing.input.reportValidity();
      return;
    }
    finishEdit(true);
    if (!draft.length && !pendingLegacyChecks().length) { setEditing(false); return; }

    saving = true;
    toggle.disabled = true;
    toggle.textContent = 'Syncing…';
    updateTools();
    try {
      await syncDraft();
      render();
      setEditing(false);
      announceSync('Saved and synced.');
    } catch {
      announceSync('');
      saving = false;
      updateTools(saveDraft()
        ? 'Couldn’t sync. Your changes are saved in this browser. Click Done editing to retry.'
        : 'Couldn’t sync or save a browser draft. Keep this tab open and click Done editing to retry.');
    } finally {
      saving = false;
      undo.disabled = !draft.length;
      toggle.disabled = false;
      toggle.textContent = active() ? 'Done editing' : 'Edit roadmap';
    }
  });
  undo.addEventListener('click', () => {
    finishEdit(false);
    draft.pop();
    render(saveDraft() ? 'Last edit undone.' : 'Last edit undone for this tab only.');
  });
  for (const button of all('[data-close-dialog]', page)) {
    button.addEventListener('click', () => button.closest('dialog').close());
  }

  async function fetchBaseline() {
    const response = await fetch('./roadmap-edits.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('Could not load shared edits');
    return readEdits(await response.json());
  }

  function removePublishedDrafts() {
    const shared = new Set(published.map((edit) => edit.key));
    const previousCount = draft.length;
    draft = draft.filter((edit) => !shared.has(edit.key));
    if (draft.length !== previousCount) saveDraft();
  }

  function acceptSnapshot(snapshot) {
    sharedRevision = snapshot.revision;
    const unique = new Map(baseline.map((edit) => [edit.key, edit]));
    for (const batch of snapshot.batches) {
      try {
        for (const edit of readEdits(JSON.parse(batch.payload))) {
          if (!unique.has(edit.key)) unique.set(edit.key, edit);
        }
      } catch { /* Ignore malformed public batches without losing valid ones. */ }
    }
    published = [...unique.values()];
    removePublishedDrafts();
  }

  async function syncDraft() {
    // Reload before writing and retry a revision conflict, so simultaneous edits
    // from two browsers never overwrite an already-synced batch.
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await window.roadmapSync.read();
      acceptSnapshot(current);
      const legacy = pendingLegacyChecks().map((row) => keyedEdit({ type: 'check', task: row.id, checked: row.legacyChecked }));
      if (!draft.length && !legacy.length) return;
      try {
        const written = await window.roadmapSync.append(current, [...legacy, ...draft]);
        acceptSnapshot(written);
        if (draft.length || pendingLegacyChecks().length) throw new Error('The server did not confirm all changes.');
        return;
      } catch (error) {
        if (attempt === 2 || !['FAILED_PRECONDITION', 'ABORTED'].includes(error.code)) throw error;
      }
    }
  }

  async function refreshShared() {
    if (active() || saving || loading || document.hidden) return;
    loading = true;
    try {
      const current = await window.roadmapSync.read();
      if (active() || saving || current.revision <= sharedRevision) return;
      acceptSnapshot(current);
      render();
      if (!draft.length && syncStatus.textContent.startsWith('Couldn’t')) announceSync('');
    } catch {
      if (sharedRevision < 0 && !active()) announceSync('Couldn’t load shared changes. Showing this browser’s roadmap.');
    } finally {
      loading = false;
    }
  }

  async function init() {
    try { draft = readEdits(JSON.parse(readStorage(draftKey))); } catch { /* No saved draft. */ }
    try { baseline = await fetchBaseline(); } catch { /* The built-in task list still works. */ }
    published = [...baseline];
    removePublishedDrafts();
    render();
    toggle.hidden = false;
    refreshShared();
    window.addEventListener('focus', refreshShared);
    document.addEventListener('visibilitychange', refreshShared);
    window.setInterval(refreshShared, 30000);
  }

  init();
})();
