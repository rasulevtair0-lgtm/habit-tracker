'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getStreak, mondayOf, isValidDate, addDays, todayIn } = require('../server/stats');

// 2026-12-21 — понедельник, 2026-12-23 — среда
test('даты: понедельник недели, границы месяца и проверка формата', () => {
  assert.equal(mondayOf('2026-12-27'), '2026-12-21');
  assert.equal(mondayOf('2026-12-21'), '2026-12-21');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('2028-02-29'), true);
});

test('ежедневная цель: серия в днях, сегодня без отметки её не обрывает', () => {
  const dates = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-21', '2026-12-22'];
  assert.deepEqual(getStreak(dates, 7, '2026-12-23'), { current: 2, best: 3, unit: 'day' });
  assert.deepEqual(getStreak(dates, 7, '2026-12-24'), { current: 0, best: 3, unit: 'day' });
  assert.deepEqual(getStreak([...dates, '2026-12-23'], 7, '2026-12-23'), { current: 3, best: 3, unit: 'day' });
});

test('цель меньше 7: серия в неделях, текущая неделя её не обрывает', () => {
  const dates = ['2026-12-07', '2026-12-09', '2026-12-15', '2026-12-20', '2026-12-21'];
  assert.deepEqual(getStreak(dates, 2, '2026-12-23'), { current: 2, best: 2, unit: 'week' });
  assert.deepEqual(getStreak([...dates, '2026-12-22'], 2, '2026-12-23'), { current: 3, best: 3, unit: 'week' });
});

test('без отметок серии нулевые', () => {
  assert.deepEqual(getStreak([], 3, '2026-12-23'), { current: 0, best: 0, unit: 'week' });
});

test('сегодняшняя дата зависит от часового пояса', () => {
  const now = new Date('2026-12-31T20:30:00Z');
  assert.equal(todayIn('UTC', now), '2026-12-31');
  assert.equal(todayIn('Asia/Tokyo', now), '2027-01-01');
});
