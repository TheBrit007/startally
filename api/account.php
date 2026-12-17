<?php
// Sail Star Counter optional accounts. Zero-knowledge: plans are encrypted in the browser
// (AES-256-GCM, key from the password via PBKDF2-SHA256 + HKDF), so this server only ever stores
// ciphertext, a username, and Argon2id hashes of keys derived in the browser. No email, no PDFs.
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, private');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");

const SESSION_DAYS = 30;
const MAX_VAULT = 600000;          // bytes of base64 ciphertext
const FAIL_LIMIT = 10;             // failed sign-ins per username or address
const FAIL_WINDOW = 900;           // seconds
const COOKIE = '__Host-ssc';

function out(int $code, array $body = []): never {
  http_response_code($code);
  echo json_encode($body ?: ['ok' => $code < 400]);
  exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(405, ['error' => 'POST only']);
// Cross-site requests are refused: a JSON body, a custom header and, when sent, our own Origin.
if (($_SERVER['HTTP_X_SSC'] ?? '') !== '1') out(403, ['error' => 'Bad request']);
if (!str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) out(415, ['error' => 'JSON only']);
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$host = $_SERVER['HTTP_HOST'] ?? '';
if ($origin !== '' && $origin !== 'https://' . $host) out(403, ['error' => 'Bad origin']);

$raw = file_get_contents('php://input', false, null, 0, MAX_VAULT + 20000);
$in = json_decode($raw ?: '{}', true);
if (!is_array($in)) out(400, ['error' => 'Bad JSON']);

// The database lives next to the website folder, never inside it, so it cannot be downloaded.
$dir = dirname(realpath($_SERVER['DOCUMENT_ROOT'])) . '/sailstar-data';
if (!is_dir($dir) && !mkdir($dir, 0700, true)) out(500, ['error' => 'Storage unavailable']);
$db = new PDO('sqlite:' . $dir . '/accounts.sqlite', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$db->exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000; PRAGMA foreign_keys=ON;');
$db->exec('CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  auth_hash TEXT NOT NULL, rec_hash TEXT NOT NULL, wrap_pw TEXT NOT NULL, wrap_rec TEXT NOT NULL,
  vault TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL)');
$db->exec('CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL)');
$db->exec('CREATE TABLE IF NOT EXISTS fails (k TEXT NOT NULL, at INTEGER NOT NULL)');
$db->exec('CREATE INDEX IF NOT EXISTS fails_k ON fails(k, at)');
$now = time();
if (random_int(0, 50) === 0) {
  $db->prepare('DELETE FROM sessions WHERE expires < ?')->execute([$now]);
  $db->prepare('DELETE FROM fails WHERE at < ?')->execute([$now - FAIL_WINDOW]);
}

function hashOf(string $s): string { return password_hash($s, PASSWORD_ARGON2ID); }
function tokenHash(string $t): string { return hash('sha256', $t); }
function str(array $in, string $k, int $max): string {
  $v = $in[$k] ?? '';
  if (!is_string($v) || $v === '' || strlen($v) > $max) out(400, ['error' => "Missing $k"]);
  return $v;
}
function b64(array $in, string $k, int $max): string {
  $v = str($in, $k, $max);
  if (!preg_match('~^[A-Za-z0-9+/=._:-]+$~', $v)) out(400, ['error' => "Bad $k"]);
  return $v;
}
function username(array $in): string {
  $u = strtolower(trim((string)($in['username'] ?? '')));
  if (!preg_match('~^[a-z0-9][a-z0-9._-]{2,31}$~', $u)) out(400, ['error' => 'Usernames are 3 to 32 letters, numbers, dots, dashes or underscores.']);
  return $u;
}
function ip(): string {
  $f = (string)($_SERVER['HTTP_X_FORWARDED_FOR'] ?? '');
  return $f !== '' ? trim(explode(',', $f)[0]) : (string)($_SERVER['REMOTE_ADDR'] ?? '');
}
function throttled(PDO $db, array $keys, int $now): bool {
  $q = $db->prepare('SELECT COUNT(*) FROM fails WHERE k = ? AND at > ?');
  foreach ($keys as $k) { $q->execute([$k, $now - FAIL_WINDOW]); if ((int)$q->fetchColumn() >= FAIL_LIMIT) return true; }
  return false;
}
function fail(PDO $db, array $keys, int $now): void {
  $q = $db->prepare('INSERT INTO fails (k, at) VALUES (?, ?)');
  foreach ($keys as $k) $q->execute([$k, $now]);
}
function startSession(PDO $db, int $uid, int $now): void {
  $t = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
  $db->prepare('INSERT INTO sessions (token, user_id, expires) VALUES (?, ?, ?)')->execute([tokenHash($t), $uid, $now + SESSION_DAYS * 86400]);
  setcookie(COOKIE, $t, ['expires' => $now + SESSION_DAYS * 86400, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}
function endSession(PDO $db): void {
  if (!empty($_COOKIE[COOKIE])) $db->prepare('DELETE FROM sessions WHERE token = ?')->execute([tokenHash((string)$_COOKIE[COOKIE])]);
  setcookie(COOKIE, '', ['expires' => 1, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Strict']);
}
function sessionUser(PDO $db, int $now): ?array {
  $t = (string)($_COOKIE[COOKIE] ?? '');
  if ($t === '') return null;
  $q = $db->prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?');
  $q->execute([tokenHash($t), $now]);
  return $q->fetch(PDO::FETCH_ASSOC) ?: null;
}
function account(array $u): array {
  return ['username' => $u['username'], 'wrapPw' => $u['wrap_pw'], 'vault' => $u['vault'], 'ver' => (int)$u['ver'], 'updated' => (int)$u['updated']];
}
// Checks a key against a stored hash. With no account it still spends the same time, so a reply
// does not reveal whether a username exists.
function check(string $key, ?string $hash): bool {
  if ($hash === null) { password_verify($key, hashOf('no account')); return false; }
  return password_verify($key, $hash);
}

$action = (string)($in['action'] ?? '');
switch ($action) {
  case 'signup': {
    $u = username($in);
    $keys = ['signup:' . ip()];
    if (throttled($db, $keys, $now)) out(429, ['error' => 'Too many new accounts from here. Wait 15 minutes.']);
    fail($db, $keys, $now); // every sign-up counts toward the limit
    $q = $db->prepare('SELECT 1 FROM users WHERE username = ?'); $q->execute([$u]);
    if ($q->fetchColumn()) { out(409, ['error' => 'That username is taken.']); }
    $db->prepare('INSERT INTO users (username, auth_hash, rec_hash, wrap_pw, wrap_rec, vault, ver, created, updated) VALUES (?,?,?,?,?,?,1,?,?)')
      ->execute([$u, hashOf(b64($in, 'auth', 100)), hashOf(b64($in, 'recAuth', 100)), b64($in, 'wrapPw', 400), b64($in, 'wrapRec', 400), b64($in, 'vault', MAX_VAULT), $now, $now]);
    startSession($db, (int)$db->lastInsertId(), $now);
    out(200, ['ok' => true, 'ver' => 1]);
  }
  case 'login': {
    $u = username($in);
    $keys = ['u:' . $u, 'ip:' . ip()];
    if (throttled($db, $keys, $now)) out(429, ['error' => 'Too many tries. Wait 15 minutes.']);
    $q = $db->prepare('SELECT * FROM users WHERE username = ?'); $q->execute([$u]);
    $row = $q->fetch(PDO::FETCH_ASSOC);
    $ok = check(b64($in, 'auth', 100), $row['auth_hash'] ?? null);
    if (!$row || !$ok) { fail($db, $keys, $now); out(401, ['error' => 'Wrong username or password.']); }
    startSession($db, (int)$row['id'], $now);
    out(200, account($row));
  }
  case 'me': {
    $row = sessionUser($db, $now);
    if (!$row) out(401, ['error' => 'Signed out']);
    out(200, account($row));
  }
  case 'save': {
    $row = sessionUser($db, $now);
    if (!$row) out(401, ['error' => 'Signed out']);
    $ver = (int)($in['ver'] ?? 0);
    $q = $db->prepare('UPDATE users SET vault = ?, ver = ver + 1, updated = ? WHERE id = ? AND ver = ?');
    $q->execute([b64($in, 'vault', MAX_VAULT), $now, $row['id'], $ver]);
    if ($q->rowCount() !== 1) out(409, ['error' => 'Changed on another device', 'vault' => $row['vault'], 'ver' => (int)$row['ver']]);
    out(200, ['ok' => true, 'ver' => $ver + 1]);
  }
  case 'logout': {
    endSession($db);
    out(200);
  }
  case 'password': {
    $row = sessionUser($db, $now);
    if (!$row) out(401, ['error' => 'Signed out']);
    $keys = ['u:' . $row['username'], 'ip:' . ip()];
    if (throttled($db, $keys, $now)) out(429, ['error' => 'Too many tries. Wait 15 minutes.']);
    if (!password_verify(b64($in, 'auth', 100), $row['auth_hash'])) { fail($db, $keys, $now); out(401, ['error' => 'Your current password is wrong.']); }
    $db->prepare('UPDATE users SET auth_hash = ?, wrap_pw = ?, updated = ? WHERE id = ?')->execute([hashOf(b64($in, 'newAuth', 100)), b64($in, 'newWrapPw', 400), $now, $row['id']]);
    // Every other device is signed out.
    $db->prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?')->execute([$row['id'], tokenHash((string)$_COOKIE[COOKIE])]);
    out(200);
  }
  case 'recover': {
    // The recovery code proves the account and unlocks the data key; the browser then sets a new password.
    $u = username($in);
    $keys = ['u:' . $u, 'ip:' . ip()];
    if (throttled($db, $keys, $now)) out(429, ['error' => 'Too many tries. Wait 15 minutes.']);
    $q = $db->prepare('SELECT * FROM users WHERE username = ?'); $q->execute([$u]);
    $row = $q->fetch(PDO::FETCH_ASSOC);
    $ok = check(b64($in, 'recAuth', 100), $row['rec_hash'] ?? null);
    if (!$row || !$ok) { fail($db, $keys, $now); out(401, ['error' => 'That username and recovery code do not match.']); }
    if (!isset($in['newAuth'])) out(200, ['wrapRec' => $row['wrap_rec']]);
    $db->prepare('UPDATE users SET auth_hash = ?, wrap_pw = ?, updated = ? WHERE id = ?')->execute([hashOf(b64($in, 'newAuth', 100)), b64($in, 'newWrapPw', 400), $now, $row['id']]);
    $db->prepare('DELETE FROM sessions WHERE user_id = ?')->execute([$row['id']]);
    startSession($db, (int)$row['id'], $now);
    $q->execute([$u]);
    out(200, account($q->fetch(PDO::FETCH_ASSOC)));
  }
  case 'delete': {
    $row = sessionUser($db, $now);
    if (!$row) out(401, ['error' => 'Signed out']);
    $keys = ['u:' . $row['username'], 'ip:' . ip()];
    if (throttled($db, $keys, $now)) out(429, ['error' => 'Too many tries. Wait 15 minutes.']);
    if (!password_verify(b64($in, 'auth', 100), $row['auth_hash'])) { fail($db, $keys, $now); out(401, ['error' => 'Wrong password.']); }
    $db->prepare('DELETE FROM sessions WHERE user_id = ?')->execute([$row['id']]);
    $db->prepare('DELETE FROM users WHERE id = ?')->execute([$row['id']]);
    $db->exec('VACUUM');
    endSession($db);
    out(200);
  }
  default:
    out(400, ['error' => 'Unknown action']);
}
