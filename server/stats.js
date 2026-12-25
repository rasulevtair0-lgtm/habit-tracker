'use strict';

// Даты и серии. Даты — строки YYYY-MM-DD, арифметика в UTC, чтобы не зависеть от перевода часов.

const DAY_MS = 86400000;

function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function addDays(date, n) {
  return new Date(Date.parse(date + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
}

function mondayOf(date) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

function localToday(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// Сегодняшняя дата в заданном часовом поясе: на Vercel часы сервера идут по UTC
function todayIn(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// periods — множество выполненных периодов (дней или понедельников), step — длина периода в днях
function countStreaks(periods, currentPeriod, step) {
  let current = 0;
  // Незаконченный период серию не обрывает
  let cursor = periods.has(currentPeriod) ? currentPeriod : addDays(currentPeriod, -step);
  while (periods.has(cursor)) {
    current++;
    cursor = addDays(cursor, -step);
  }

  let best = 0;
  let run = 0;
  let previous = null;
  for (const period of [...periods].sort()) {
    run = previous !== null && addDays(previous, step) === period ? run + 1 : 1;
    best = Math.max(best, run);
    previous = period;
  }
  return { current, best };
}

function getStreak(dates, goal, today) {
  if (goal === 7) {
    return { ...countStreaks(new Set(dates), today, 1), unit: 'day' };
  }
  const perWeek = new Map();
  for (const date of dates) {
    const week = mondayOf(date);
    perWeek.set(week, (perWeek.get(week) || 0) + 1);
  }
  const doneWeeks = new Set([...perWeek].filter(([, n]) => n >= goal).map(([week]) => week));
  return { ...countStreaks(doneWeeks, mondayOf(today), 7), unit: 'week' };
}

module.exports = { isValidDate, addDays, mondayOf, localToday, todayIn, getStreak };
