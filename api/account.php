<?php
// Sail Star Counter optional accounts. Zero-knowledge: plans are encrypted in the browser
// (AES-256-GCM, key from the password via PBKDF2-SHA256 + HKDF), so this server only ever stores
// ciphertext, a username, and Argon2id hashes of keys derived in the browser. No email, no PDFs.
declare(strict_types=1);

require __DIR__ . '/_common.php';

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
    bump($dir, 'acct', 'signup');
    out(200, ['ok' => true, 'ver' => 1]);
  }
  case 'login': {
    $u = username($in);
    $keys = ['u:' . $u, 'ip:' . ip()];
    if (throttled($db, $keys, $now)) out(429, ['error' => 'Too many tries. Wait 15 minutes.']);
    $q = $db->prepare('SELECT * FROM users WHERE username = ?'); $q->execute([$u]);
    $row = $q->fetch(PDO::FETCH_ASSOC);
    $ok = check(b64($in, 'auth', 100), $row['auth_hash'] ?? null);
    if (!$row || !$ok) { fail($db, $keys, $now); bump($dir, 'acct', 'login_fail'); out(401, ['error' => 'Wrong username or password.']); }
    startSession($db, (int)$row['id'], $now);
    bump($dir, 'acct', 'login');
    out(200, account($row) + (isAdmin($row) ? ['admin' => true] : []));
  }
  case 'me': {
    $row = sessionUser($db, $now);
    if (!$row) out(401, ['error' => 'Signed out']);
    out(200, account($row) + (isAdmin($row) ? ['admin' => true] : []));
  }
  case 'save': {
    $row = sessionUser($db, $now);
    if (!$row) out(401, ['error' => 'Signed out']);
    $ver = (int)($in['ver'] ?? 0);
    $q = $db->prepare('UPDATE users SET vault = ?, ver = ver + 1, updated = ? WHERE id = ? AND ver = ?');
    $q->execute([b64($in, 'vault', MAX_VAULT), $now, $row['id'], $ver]);
    if ($q->rowCount() !== 1) out(409, ['error' => 'Changed on another device', 'vault' => $row['vault'], 'ver' => (int)$row['ver']]);
    bump($dir, 'acct', 'save');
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
    bump($dir, 'acct', 'password');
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
    if (!$row || !$ok) { fail($db, $keys, $now); bump($dir, 'acct', 'recover_fail'); out(401, ['error' => 'That username and recovery code do not match.']); }
    if (!isset($in['newAuth'])) out(200, ['wrapRec' => $row['wrap_rec']]);
    $db->prepare('UPDATE users SET auth_hash = ?, wrap_pw = ?, updated = ? WHERE id = ?')->execute([hashOf(b64($in, 'newAuth', 100)), b64($in, 'newWrapPw', 400), $now, $row['id']]);
    $db->prepare('DELETE FROM sessions WHERE user_id = ?')->execute([$row['id']]);
    startSession($db, (int)$row['id'], $now);
    bump($dir, 'acct', 'recover');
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
    bump($dir, 'acct', 'delete');
    out(200);
  }
  default:
    out(400, ['error' => 'Unknown action']);
}
