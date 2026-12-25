'use strict';

// Операции с привычками и отметками, проверка входных данных.

const { isValidDate, addDays, mondayOf, localToday, getStreak } = require('./stats');

const COLORS = ['green', 'teal', 'blue', 'violet', 'pink', 'red', 'orange', 'brown'];
const ACTIVITY_WEEKS = 18;

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const normalize = (name) => name.toLocaleLowerCase('ru-RU');

const toHabit = (row) => ({ id: row.id, name: row.name, color: row.color, goal: row.goal });

// getToday передаётся параметром, чтобы тесты не зависели от текущей даты
function createHabits(db, getToday = localToday) {
  // Изменения идут строго по очереди: между проверкой и записью есть сетевые запросы,
  // и без очереди два одновременных запроса создали бы привычки с одинаковым названием
  let queue = Promise.resolve();
  const inOrder = (fn) => (...args) => {
    const result = queue.then(() => fn(...args));
    queue = result.catch(() => {});
    return result;
  };

  // На Vercel серверов может быть несколько, поэтому проверка названия и запись идут одной транзакцией
  const inTransaction = (fn) => async (...args) => {
    const tx = await db.transaction('write');
    try {
      const result = await fn(tx, ...args);
      await tx.commit();
      return result;
    } finally {
      tx.close(); // без commit откатывает изменения
    }
  };

  const find = async (id, source = db) => {
    const { rows: [row] } = await source.execute({ sql: 'SELECT * FROM habits WHERE id = ?', args: [id] });
    if (!row) throw new ApiError(404, 'Привычка не найдена');
    return row;
  };

  // Сравнение в JS: lower() в SQLite не понимает кириллицу
  const assertUnique = async (tx, name, exceptId) => {
    const { rows } = await tx.execute('SELECT id, name FROM habits');
    const taken = rows.some((row) => row.id !== exceptId && normalize(row.name) === normalize(name));
    if (taken) throw new ApiError(409, 'Привычка с таким названием уже есть, проверьте и архив');
  };

  function validate(body, partial) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ApiError(400, 'Ожидался JSON-объект');
    }
    const out = {};
    if (!partial || body.name !== undefined) {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) throw new ApiError(400, 'Введите название');
      if (name.length > 40) throw new ApiError(400, 'Название не длиннее 40 символов');
      out.name = name;
    }
    if (!partial || body.color !== undefined) {
      if (!COLORS.includes(body.color)) throw new ApiError(400, 'Выберите цвет из списка');
      out.color = body.color;
    }
    if (!partial || body.goal !== undefined) {
      if (!Number.isInteger(body.goal) || body.goal < 1 || body.goal > 7) {
        throw new ApiError(400, 'Цель — от 1 до 7 дней в неделю');
      }
      out.goal = body.goal;
    }
    if (partial && body.archived !== undefined) {
      if (typeof body.archived !== 'boolean') throw new ApiError(400, 'archived должно быть true или false');
      out.archived = body.archived ? 1 : 0;
    }
    return out;
  }

  async function create(tx, body) {
    const data = validate(body, false);
    await assertUnique(tx, data.name);
    const { lastInsertRowid } = await tx.execute({
      sql: 'INSERT INTO habits (name, color, goal, created_at) VALUES (?, ?, ?, ?)',
      args: [data.name, data.color, data.goal, new Date().toISOString()]
    });
    return toHabit({ id: Number(lastInsertRowid), ...data });
  }

  async function update(tx, id, body) {
    const row = await find(id, tx);
    const next = { ...row, ...validate(body, true) };
    if (next.name !== row.name) await assertUnique(tx, next.name, row.id);
    await tx.execute({
      sql: 'UPDATE habits SET name = ?, color = ?, goal = ?, archived = ? WHERE id = ?',
      args: [next.name, next.color, next.goal, next.archived, row.id]
    });
    return toHabit(next);
  }

  async function remove(id) {
    await find(id);
    // Отметки удаляются явно: в Turso проверка внешних ключей зависит от соединения
    await db.batch([
      { sql: 'DELETE FROM marks WHERE habit_id = ?', args: [id] },
      { sql: 'DELETE FROM habits WHERE id = ?', args: [id] }
    ], 'write');
  }

  async function setMark(id, date, done) {
    const row = await find(id);
    if (!isValidDate(date)) throw new ApiError(400, 'Некорректная дата');
    if (date > getToday()) throw new ApiError(400, 'Будущий день отметить нельзя');
    if (row.archived) throw new ApiError(409, 'Привычка в архиве');
    const sql = done
      ? 'INSERT OR IGNORE INTO marks (habit_id, date) SELECT id, ? FROM habits WHERE id = ?'
      : 'DELETE FROM marks WHERE date = ? AND habit_id = ?';
    await db.execute({ sql, args: [date, row.id] });
  }

  async function overview(week) {
    const today = getToday();
    if (week !== undefined && !isValidDate(week)) throw new ApiError(400, 'Некорректная дата недели');
    const monday = mondayOf(week ?? today);
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));

    // Оба запроса уходят в базу за одно обращение
    const [{ rows }, { rows: allMarks }] = await db.batch([
      'SELECT * FROM habits ORDER BY id',
      'SELECT habit_id, date FROM marks ORDER BY date'
    ], 'read');
    const active = rows.filter((row) => !row.archived);
    const datesOf = new Map(rows.map((row) => [row.id, []]));
    for (const mark of allMarks) datesOf.get(mark.habit_id)?.push(mark.date);

    const perDay = new Map();
    let planDone = 0;
    let planTotal = 0;
    const habits = active.map((row) => {
      const dates = datesOf.get(row.id);
      for (const date of dates) perDay.set(date, (perDay.get(date) || 0) + 1);
      const marks = dates.filter((date) => days.includes(date));
      planDone += Math.min(marks.length, row.goal);
      planTotal += row.goal;
      return { ...toHabit(row), marks, streak: getStreak(dates, row.goal, today) };
    });

    const activity = [];
    for (let d = addDays(mondayOf(today), -7 * (ACTIVITY_WEEKS - 1)); d <= today; d = addDays(d, 1)) {
      activity.push({ date: d, count: perDay.get(d) || 0 });
    }

    return {
      today,
      days,
      habits,
      archived: rows.filter((row) => row.archived).map(toHabit),
      summary: {
        todayDone: perDay.get(today) || 0,
        todayTotal: active.length,
        weekPercent: planTotal ? Math.floor((planDone / planTotal) * 100) : 0
      },
      activity
    };
  }

  return {
    create: inOrder(inTransaction(create)),
    update: inOrder(inTransaction(update)),
    remove: inOrder(remove),
    setMark: inOrder(setMark),
    overview
  };
}

module.exports = { createHabits, ApiError };
