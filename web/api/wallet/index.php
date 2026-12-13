<?php
// Reads a wallet for the site on a PHP host: the same two answers as server.py.
//   GET   {"state": "live" | "no-key" | "ended"}
//   POST  {"address": "..."}  ->  {"holdings": [{id, symbol, name, share}]}
// The Coingecko API key is kept outside the web root, in catalyst-private/config.php beside the site's folder:
//   <?php return ['key' => '...', 'until' => '2026-12-31T23:59:59Z', 'store' => 'C:/.../tmp/catalyst'];
// 'until' and 'store' may be left out. 'store' is a folder PHP can write to, also outside the web root.
declare(strict_types=1);

const KEEP = 60;              // seconds an answer is reused
const PER_MINUTE = 60;        // wallet reads a minute, all visitors together
const PER_VISITOR = 12;       // and from one connection
const PER_DAY = 5000;         // and a day
const ASK_AGAIN = 3600;       // seconds before a key the API refused is tried again

function answer(int $status, array $body): never
{
    http_response_code($status);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

ini_set('display_errors', '0');
$private = dirname(__DIR__, 3) . '/catalyst-private';
$config = is_file("$private/config.php") ? require "$private/config.php" : [];
$key = trim((string) ($config['key'] ?? ''));
$now = time();
$store = rtrim((string) ($config['store'] ?? $private), '/\\');
if ($key !== '' && !is_dir("$store/cache")) {
    @mkdir("$store/cache", 0700, true);
}

// One small file holds the counters and the moment the key was last refused. No address and no IP is written to it.
function counters(callable $change): mixed
{
    global $store;
    $f = @fopen("$store/state.json", 'c+');
    if (!$f) {
        return $change([])[1];
    }
    flock($f, LOCK_EX);
    [$next, $result] = $change(json_decode(stream_get_contents($f) ?: '[]', true) ?: []);
    ftruncate($f, 0);
    rewind($f);
    fwrite($f, json_encode($next));
    flock($f, LOCK_UN);
    fclose($f);
    return $result;
}

$refused = (int) (json_decode((string) @file_get_contents("$store/state.json"), true)['refused'] ?? 0);
$past = isset($config['until']) && $now > (int) strtotime((string) $config['until']);
$state = $key === '' ? 'no-key' : ($past || $now - $refused < ASK_AGAIN ? 'ended' : 'live');

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    answer(200, ['state' => $state]);
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || !str_contains($_SERVER['CONTENT_TYPE'] ?? '', 'json')) {
    answer(404, ['error' => 'unknown']);
}
$asked = json_decode((string) file_get_contents('php://input', false, null, 0, 500), true);
$address = is_array($asked) && is_string($asked['address'] ?? null) ? $asked['address'] : '';
if (!preg_match('/^[1-9A-HJ-NP-Za-km-z]{32,44}$/D', $address)) {
    answer(400, ['error' => 'address']);
}
if ($state !== 'live') {
    answer(503, ['error' => $state]);
}

// Answers are reused for a minute, under a name that cannot be turned back into the address.
foreach (glob("$store/cache/*.json") ?: [] as $old) {
    if ($now - (int) @filemtime($old) > KEEP) {
        @unlink($old);
    }
}
$kept = "$store/cache/" . hash_hmac('sha256', $address, $key) . '.json';
if (is_file($kept) && is_array($hit = json_decode((string) file_get_contents($kept), true))) {
    answer(200, $hit);
}

$visitor = substr(hash_hmac('sha256', $_SERVER['REMOTE_ADDR'] ?? '', $key . intdiv($now, 86400)), 0, 16);
$allowed = counters(function (array $c) use ($now, $visitor): array {
    $recent = array_values(array_filter($c['recent'] ?? [], fn ($r) => $now - $r[0] < 60));
    $day = gmdate('Y-m-d', $now);
    $today = ($c['day'] ?? '') === $day ? (int) $c['today'] : 0;
    $mine = count(array_filter($recent, fn ($r) => $r[1] === $visitor));
    $ok = count($recent) < PER_MINUTE && $mine < PER_VISITOR && $today < PER_DAY;
    if ($ok) {
        $recent[] = [$now, $visitor];
        $today++;
    }
    return [['recent' => $recent, 'day' => $day, 'today' => $today] + $c, $ok];
});
if (!$allowed) {
    answer(429, ['error' => 'busy']);
}

$ch = curl_init("https://pro-api.coingecko.com/api/v3/onchain/wallets/$address/balances?networks=solana&per_page=100&value_usd_min=0.01");
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 20,
    CURLOPT_HTTPHEADER => ['accept: application/json', "x-cg-pro-api-key: $key"],
    CURLOPT_SSL_OPTIONS => CURLSSLOPT_NATIVE_CA,   // Windows hosts keep their certificates in the system store
]);
$raw = curl_exec($ch);
$code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
if ($code === 401 || $code === 403) {
    counters(fn (array $c): array => [['refused' => $now] + $c, null]);
    answer(503, ['error' => 'ended']);
}
if ($code === 429) {
    answer(429, ['error' => 'busy']);
}
if (in_array($code, [400, 404, 422], true)) {
    answer(400, ['error' => 'address']);
}
$rows = $code === 200 ? (json_decode((string) $raw, true)['data']['attributes']['balances'] ?? null) : null;
if (!is_array($rows)) {
    answer(502, ['error' => 'upstream']);
}

$held = [];
foreach ($rows as $b) {
    $coin = $b['coingecko_coin_id'] ?? null;
    $value = (float) ($b['value_usd'] ?? 0);
    if (!$coin || $value <= 0) {
        continue;
    }
    $held[$coin] ??= ['id' => $coin, 'symbol' => $b['symbol'] ?? '', 'name' => $b['name'] ?? '', 'value' => 0.0];
    $held[$coin]['value'] += $value;
}
$total = array_sum(array_column($held, 'value'));
usort($held, fn ($a, $b) => $b['value'] <=> $a['value']);
$body = ['holdings' => array_map(fn ($h) => ['id' => $h['id'], 'symbol' => $h['symbol'], 'name' => $h['name'], 'share' => round($h['value'] / $total, 4)], $held)];
@file_put_contents($kept, json_encode($body));
answer(200, $body);
