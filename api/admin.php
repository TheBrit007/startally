<?php
// Admin statistics for Sail Star Counter. Only signed-in admin accounts get an answer. Everything
// here is a count or a total: account plans stay encrypted and are never read.
declare(strict_types=1);
const MAX_BODY = 400;
require __DIR__ . '/_common.php';

$me = sessionUser($db, $now);
if (!$me) out(401, ['error' => 'Signed out']);
if (!isAdmin($me)) out(403, ['error' => 'Not an admin account']);
if (($in['action'] ?? '') !== 'stats') out(400, ['error' => 'Unknown action']);

$days = (int)($in['days'] ?? 30);
if (!in_array($days, [7, 30, 90, 365], true)) $days = 30;
$from = gmdate('Y-m-d', $now - ($days - 1) * 86400);
$dayList = [];
for ($i = $days - 1; $i >= 0; $i--) $dayList[] = gmdate('Y-m-d', $now - $i * 86400);

$s = statsDb($dir);
$series = function (string $kind, string $key) use ($s, $from, $dayList): array {
  $q = $s->prepare('SELECT day, n FROM hits WHERE kind = ? AND key = ? AND day >= ?');
  $q->execute([$kind, $key, $from]);
  $m = $q->fetchAll(PDO::FETCH_KEY_PAIR);
  return array_map(fn($d) => (int)($m[$d] ?? 0), $dayList);
};
$viewsByDay = array_fill(0, count($dayList), 0);
$q = $s->prepare("SELECT day, SUM(n) FROM hits WHERE kind = 'view' AND day >= ? GROUP BY day");
$q->execute([$from]);
$vm = $q->fetchAll(PDO::FETCH_KEY_PAIR);
foreach ($dayList as $i => $d) $viewsByDay[$i] = (int)($vm[$d] ?? 0);
$top = function (string $kind, int $limit = 12) use ($s, $from): array {
  $q = $s->prepare("SELECT key, SUM(n) AS n FROM hits WHERE kind = ? AND day >= ? GROUP BY key ORDER BY n DESC LIMIT $limit");
  $q->execute([$kind, $from]);
  return array_map(fn($r) => ['key' => $r['key'], 'n' => (int)$r['n']], $q->fetchAll(PDO::FETCH_ASSOC));
};
$fromTs = strtotime($from . 'T00:00:00Z');
$one = function (string $sql, array $args = []) use ($db) { $q = $db->prepare($sql); $q->execute($args); return (int)$q->fetchColumn(); };
$newByDay = array_fill(0, count($dayList), 0);
$q = $db->prepare("SELECT strftime('%Y-%m-%d', created, 'unixepoch') AS d, COUNT(*) FROM users WHERE created >= ? GROUP BY d");
$q->execute([$fromTs]);
$nm = $q->fetchAll(PDO::FETCH_KEY_PAIR);
foreach ($dayList as $i => $d) $newByDay[$i] = (int)($nm[$d] ?? 0);

$file = fn($f) => is_file("$dir/$f") ? filesize("$dir/$f") + (is_file("$dir/$f-wal") ? filesize("$dir/$f-wal") : 0) : 0;
out(200, [
  'days' => $dayList,
  'traffic' => [
    'visits' => $series('visit', 'all'),
    'views' => $viewsByDay,
    'pages' => $top('view'),
    'entries' => $top('entry'),
    'referrers' => $top('ref', 20),
    'devices' => $top('device'),
    'modes' => $top('mode'),
    'events' => $top('event', 20),
  ],
  'accounts' => [
    'total' => $one('SELECT COUNT(*) FROM users'),
    'newByDay' => $newByDay,
    'active7' => $one('SELECT COUNT(*) FROM users WHERE updated >= ?', [$now - 7 * 86400]),
    'active30' => $one('SELECT COUNT(*) FROM users WHERE updated >= ?', [$now - 30 * 86400]),
    'signedIn' => $one('SELECT COUNT(DISTINCT user_id) FROM sessions WHERE expires > ?', [$now]),
    'sessions' => $one('SELECT COUNT(*) FROM sessions WHERE expires > ?', [$now]),
    'vaultBytes' => $one('SELECT COALESCE(SUM(LENGTH(vault)), 0) FROM users'),
    'events' => $top('acct', 20),
    'lockedNow' => $one('SELECT COUNT(*) FROM (SELECT k FROM fails WHERE at > ? GROUP BY k HAVING COUNT(*) >= ?)', [$now - FAIL_WINDOW, FAIL_LIMIT]),
  ],
  'server' => [
    'php' => PHP_VERSION,
    'accountsDb' => $file('accounts.sqlite'),
    'statsDb' => $file('stats.sqlite'),
    'diskFree' => @disk_free_space($dir) ?: null,
    'time' => $now,
  ],
]);
