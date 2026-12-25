'use strict';

{
  const $ = (id) => document.getElementById(id);
  const COLORS = {
    green: 'Зелёный', teal: 'Бирюзовый', blue: 'Синий', violet: 'Фиолетовый',
    pink: 'Розовый', red: 'Красный', orange: 'Оранжевый', brown: 'Коричневый'
  };
  const WEEKDAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];

  let data = null;      // последний ответ /api/overview
  let week = null;      // любая дата выбранной недели, null — текущая
  let editing = null;   // привычка в диалоге, null — новая
  let deleting = null;  // привычка, удаление которой подтверждается
  let requestNo = 0;

  // --- Вспомогательное ---

  // Весь текст попадает в страницу через textContent
  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function plural(n, one, few, many) {
    const d = n % 10;
    const h = n % 100;
    if (d === 1 && h !== 11) return one;
    if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
    return many;
  }

  const streakText = (n, unit) => `${n} ` + (unit === 'day'
    ? plural(n, 'день', 'дня', 'дней')
    : plural(n, 'неделя', 'недели', 'недель'));

  const goalText = (goal) => goal === 7
    ? 'каждый день'
    : `${goal} ${plural(goal, 'день', 'дня', 'дней')} в неделю`;

  // Даты без времени разбираются как UTC, поэтому и форматируются в UTC
  const formatDate = (date, options) =>
    new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', ...options }).format(new Date(date + 'T00:00:00Z'));

  const shiftDate = (date, days) =>
    new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

  async function api(method, url, body) {
    let res;
    try {
      res = await fetch('/api' + url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new Error('Сервер не отвечает. Изменение не сохранено');
    }
    if (res.status === 401) location.reload(); // вход истёк, сервер покажет страницу входа
    const payload = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) throw new Error(payload?.error || 'Ошибка сервера');
    return payload;
  }

  let toastTimer;
  function toast(message) {
    $('toast').textContent = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4000);
  }

  // --- Отрисовка ---

  function renderHabit(habit) {
    const days = data.days.map((date, i) => {
      const done = habit.marks.includes(date);
      const button = el('button', {
        type: 'button',
        className: 'day' + (date === data.today ? ' today' : ''),
        disabled: date > data.today,
        onclick: () => toggle(habit, date, !done)
      }, el('span', { textContent: WEEKDAYS[i] }), String(Number(date.slice(8))));
      button.dataset.key = `${habit.id}:${date}`;
      button.setAttribute('aria-pressed', done);
      button.setAttribute('aria-label', `${habit.name}, ${formatDate(date, { day: 'numeric', month: 'long' })}`);
      return button;
    });

    const { current, best, unit } = habit.streak;
    const edit = el('button', { type: 'button', className: 'btn', textContent: 'Изменить', onclick: () => openForm(habit) });
    edit.setAttribute('aria-label', `Изменить «${habit.name}»`);

    const row = el('li', { className: 'habit' },
      el('div', {},
        el('div', { className: 'habit-name', textContent: habit.name }),
        el('div', { className: 'small', textContent: `${habit.marks.length} из ${habit.goal} за неделю` })),
      el('div', { className: 'days' }, ...days),
      el('div', { className: 'streak small' },
        el('b', { textContent: streakText(current, unit) }),
        best > current ? `лучшая ${best}` : current ? 'лучшая серия' : 'серии нет'),
      edit);
    row.style.setProperty('--color', `var(--${habit.color})`);
    return row;
  }

  function renderArchived(habit) {
    const name = el('span', { className: 'habit-name', textContent: habit.name });
    name.style.setProperty('--color', `var(--${habit.color})`);
    return el('li', {}, name,
      el('button', {
        type: 'button', className: 'btn', textContent: 'Вернуть',
        onclick: () => change(() => api('PATCH', `/habits/${habit.id}`, { archived: false }))
      }),
      el('button', { type: 'button', className: 'btn btn-danger', textContent: 'Удалить', onclick: () => askDelete(habit) }));
  }

  function render() {
    const { today, days, habits, archived, summary, activity } = data;
    const isCurrent = days.includes(today);
    const has = habits.length > 0;
    const focused = document.activeElement?.dataset?.key;

    $('offline').hidden = true;
    $('today-label').textContent = formatDate(today, { weekday: 'long', day: 'numeric', month: 'long' });
    for (const id of ['summary', 'week', 'activity']) $(id).hidden = !has;
    $('empty').hidden = has;

    $('sum-today').textContent = `${summary.todayDone} из ${summary.todayTotal}`;
    $('sum-week').textContent = `${summary.weekPercent} %`;
    $('sum-week-label').textContent = isCurrent ? 'План недели' : 'План выбранной недели';

    const short = { day: 'numeric', month: 'long' };
    const sameMonth = days[0].slice(0, 7) === days[6].slice(0, 7);
    $('week-label').textContent = sameMonth
      ? `${Number(days[0].slice(8))}–${formatDate(days[6], short)}`
      : `${formatDate(days[0], short)} – ${formatDate(days[6], short)}`;
    $('this-week').hidden = isCurrent;
    $('next').disabled = isCurrent;

    $('habits').replaceChildren(...habits.map(renderHabit));
    if (focused) document.querySelector(`[data-key="${focused}"]`)?.focus();

    const activeDays = activity.filter((day) => day.count).length;
    $('activity-text').textContent =
      `${activeDays} ${plural(activeDays, 'день', 'дня', 'дней')} с отметками. Чем ярче клетка, тем больше привычек выполнено.`;
    $('heatmap').replaceChildren(...activity.map(({ date, count }) => {
      const cell = el('i', { title: `${formatDate(date, short)}: ${count} из ${habits.length}` });
      cell.style.setProperty('--level', count ? `${25 + Math.round((count / habits.length) * 75)}%` : '0%');
      return cell;
    }));

    $('archive').hidden = !archived.length;
    $('archive-title').textContent = `Архив: ${archived.length}`;
    $('archived').replaceChildren(...archived.map(renderArchived));
  }

  // Ответ на устаревший запрос не затирает более новый
  async function load() {
    const no = ++requestNo;
    try {
      const next = await api('GET', '/overview' + (week ? `?week=${week}` : ''));
      if (no !== requestNo) return;
      data = next;
      render();
    } catch {
      if (no !== requestNo) return;
      if (data) return toast('Сервер не отвечает');
      $('offline').hidden = false;
    }
  }

  // Выполняет изменение и обновляет экран; ошибку показывает в уведомлении
  async function change(action) {
    try {
      await action();
    } catch (err) {
      toast(err.message);
    }
    await load();
  }

  const toggle = (habit, date, done) =>
    change(() => api(done ? 'PUT' : 'DELETE', `/habits/${habit.id}/marks/${date}`));

  // --- Диалоги ---

  function showFormError(message) {
    $('form-error').textContent = message;
    $('form-error').hidden = !message;
  }

  function openForm(habit) {
    editing = habit;
    $('dialog-title').textContent = habit ? 'Изменить привычку' : 'Новая привычка';
    $('name').value = habit ? habit.name : '';
    $('goal').value = habit ? habit.goal : 7;
    // Новой привычке предлагается ещё не занятый цвет
    const used = data ? data.habits.map((h) => h.color) : [];
    const color = habit ? habit.color : Object.keys(COLORS).find((c) => !used.includes(c)) || 'green';
    $('color-' + color).checked = true;
    $('edit-actions').hidden = !habit;
    showFormError('');
    $('habit-dialog').showModal();
    $('name').focus();
  }

  function askDelete(habit) {
    deleting = habit;
    $('confirm-title').textContent = `Удалить «${habit.name}»?`;
    $('confirm-dialog').showModal();
  }

  $('habit-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = event.target.querySelector('[type=submit]');
    if (submit.disabled) return;
    const body = {
      name: $('name').value,
      goal: Number($('goal').value),
      color: document.querySelector('[name=color]:checked').value
    };
    submit.disabled = true;
    try {
      await (editing ? api('PATCH', `/habits/${editing.id}`, body) : api('POST', '/habits', body));
      $('habit-dialog').close();
      await load();
    } catch (err) {
      showFormError(err.message);
    } finally {
      submit.disabled = false;
    }
  });

  $('to-archive').onclick = () => {
    $('habit-dialog').close();
    change(() => api('PATCH', `/habits/${editing.id}`, { archived: true }));
  };
  $('delete').onclick = () => {
    $('habit-dialog').close();
    askDelete(editing);
  };
  $('confirm-delete').onclick = () => {
    $('confirm-dialog').close();
    change(() => api('DELETE', `/habits/${deleting.id}`));
  };
  for (const button of document.querySelectorAll('[data-close]')) {
    button.onclick = () => button.closest('dialog').close();
  }

  // --- Запуск ---

  for (let goal = 7; goal >= 1; goal--) {
    const text = goalText(goal);
    $('goal').append(el('option', { value: goal, textContent: text[0].toUpperCase() + text.slice(1) }));
  }
  for (const [key, title] of Object.entries(COLORS)) {
    const input = el('input', { type: 'radio', name: 'color', value: key, id: 'color-' + key, title });
    input.setAttribute('aria-label', title);
    input.style.setProperty('--color', `var(--${key})`);
    $('colors').append(input);
  }

  $('add').onclick = $('add-first').onclick = () => openForm(null);
  $('retry').onclick = load;
  $('prev').onclick = () => { week = shiftDate(data.days[0], -7); load(); };
  $('next').onclick = () => {
    const next = shiftDate(data.days[0], 7);
    week = shiftDate(next, 6) >= data.today ? null : next;
    load();
  };
  $('this-week').onclick = () => { week = null; load(); };

  // Если вкладка была открыта всю ночь, дата обновится при возвращении
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });

  load();
}
