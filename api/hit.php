<?php
// Anonymous visit counter. Each request adds 1 to a few daily totals (page, device, where the
// visit came from). Nothing identifies a visitor: no cookies, no IP address, no ids are stored.
declare(strict_types=1);
const MAX_BODY = 600;
require __DIR__ . '/_common.php';

const PAGES = ['/' => '/', '/index.html' => '/', '/carnival-rewards-guide.html' => '/carnival-rewards-guide.html', '/links.html' => '/links.html', '/privacy.html' => '/privacy.html'];
const EVENTS = ['folio_read', 'folio_fail', 'folio_applied', 'share_link', 'summary_card', 'install', 'cruise_added', 'shared_open', 'start_over'];
const DEVICES = ['mobile', 'tablet', 'desktop'];
const MAX_REFS_PER_DAY = 300;

$t = (string)($in['t'] ?? '');
if ($t === 'ev') {
  $e = (string)($in['e'] ?? '');
  if (!in_array($e, EVENTS, true)) out(400, ['error' => 'Unknown event']);
  bump($dir, 'event', $e);
  out(200);
}
if ($t !== 'view') out(400, ['error' => 'Unknown type']);

$page = PAGES[(string)($in['p'] ?? '')] ?? '/other';
bump($dir, 'view', $page);
if (!empty($in['nv'])) {
  bump($dir, 'visit', 'all');
  bump($dir, 'entry', $page);
  $d = (string)($in['d'] ?? '');
  bump($dir, 'device', in_array($d, DEVICES, true) ? $d : 'desktop');
  bump($dir, 'mode', empty($in['s']) ? 'browser' : 'installed app');
  $r = strtolower((string)($in['r'] ?? ''));
  if ($r !== '' && strlen($r) <= 80 && preg_match('~^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$~', $r)) {
    try {
      $s = statsDb($dir);
      $q = $s->prepare("SELECT (SELECT COUNT(*) FROM hits WHERE day = ? AND kind = 'ref'), (SELECT COUNT(*) FROM hits WHERE day = ? AND kind = 'ref' AND key = ?)");
      $q->execute([gmdate('Y-m-d'), gmdate('Y-m-d'), $r]);
      [$all, $have] = $q->fetch(PDO::FETCH_NUM);
      bump($dir, 'ref', ($have || $all < MAX_REFS_PER_DAY) ? $r : 'other sites');
    } catch (Throwable $e) {}
  } else {
    bump($dir, 'ref', 'direct or unknown');
  }
}
out(200);
