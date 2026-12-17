<?php
// Shared by account.php, admin.php and hit.php. Not a page: direct requests get 404.
declare(strict_types=1);
if (realpath((string)($_SERVER['SCRIPT_FILENAME'] ?? '')) === __FILE__) { http_response_code(404); exit; }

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

// Admins are stored as hashes of "sailstarcounter.com:admin:<username>", not as names.
const ADMIN_HASHES = ['8a5630f769444b0e28d738adc8ee152ad95f336c7767fd0105e1eb0522ca1136'];

if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(405, ['error' => 'POST only']);
// Cross-site requests are refused: a JSON body, a custom header and, when sent, our own Origin.
if (($_SERVER['HTTP_X_SSC'] ?? '') !== '1') out(403, ['error' => 'Bad request']);
if (!str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) out(415, ['error' => 'JSON only']);
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
$host = $_SERVER['HTTP_HOST'] ?? '';
if ($origin !== '' && $origin !== 'https://' . $host) out(403, ['error' => 'Bad origin']);

$raw = file_get_contents('php://input', false, null, 0, (defined('MAX_BODY') ? MAX_BODY : MAX_VAULT) + 20000);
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

function isAdmin(?array $u): bool {
  return $u !== null && in_array(hash('sha256', 'sailstarcounter.com:admin:' . strtolower((string)$u['username'])), ADMIN_HASHES, true);
}
// Anonymous counters in a separate file: day, kind, key and a count. No addresses, no cookies, no ids.
function statsDb(string $dir): PDO {
  static $s = null;
  if ($s) return $s;
  $s = new PDO('sqlite:' . $dir . '/stats.sqlite', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
  $s->exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=4000;');
  $s->exec('CREATE TABLE IF NOT EXISTS hits (day TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, kind, key))');
  return $s;
}
function bump(string $dir, string $kind, string $key, int $n = 1): void {
  try {
    statsDb($dir)->prepare('INSERT INTO hits (day, kind, key, n) VALUES (?, ?, ?, ?) ON CONFLICT(day, kind, key) DO UPDATE SET n = n + excluded.n')
      ->execute([gmdate('Y-m-d'), $kind, $key, $n]);
  } catch (Throwable $e) { /* counting must never break the site */ }
}
