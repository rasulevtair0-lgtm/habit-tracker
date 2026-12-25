'use strict';

// Вход по одному паролю. В cookie лежит срок действия и подпись, ключ подписи — сам пароль,
// поэтому на сервере ничего хранить не нужно, а смена пароля завершает все сеансы.

const crypto = require('node:crypto');

const COOKIE = 'session';
const MAX_AGE = 30 * 24 * 60 * 60; // 30 дней в секундах

const sha256 = (text) => crypto.createHash('sha256').update(text).digest();
const isSame = (a, b) => crypto.timingSafeEqual(sha256(a), sha256(b));
const sign = (expires, password) =>
  crypto.createHmac('sha256', password).update(`${COOKIE}:${expires}`).digest('base64url');

function sessionCookie(password, secure, now = Date.now()) {
  const expires = Math.floor(now / 1000) + MAX_AGE;
  return `${COOKIE}=${expires}.${sign(expires, password)}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Lax`
    + (secure ? '; Secure' : '');
}

function hasSession(cookieHeader, password, now = Date.now()) {
  const match = /(?:^|;\s*)session=(\d{1,12})\.([\w-]+)/.exec(cookieHeader || '');
  return Boolean(match) && Number(match[1]) > now / 1000 && isSame(match[2], sign(match[1], password));
}

module.exports = { isSame, sessionCookie, hasSession };
