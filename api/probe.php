<?php
header('Content-Type: application/json');
header('Cache-Control: no-store');
$up = dirname(__DIR__, 2);
echo json_encode([
  'php' => PHP_VERSION,
  'sqlite' => extension_loaded('pdo_sqlite'),
  'mysql' => extension_loaded('pdo_mysql'),
  'sodium' => extension_loaded('sodium'),
  'argon2id' => defined('PASSWORD_ARGON2ID'),
  'parentWritable' => is_writable($up),
  'parentIsDocroot' => realpath($up) === realpath($_SERVER['DOCUMENT_ROOT'] ?? ''),
  'docrootDepth' => substr_count(realpath($_SERVER['DOCUMENT_ROOT'] ?? '/'), DIRECTORY_SEPARATOR),
  'upDepth' => substr_count(realpath($up), DIRECTORY_SEPARATOR),
]);
