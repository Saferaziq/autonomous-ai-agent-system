# Run in Windows PowerShell on the VPS. Keep the original polling test stopped.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Invoke-BotApi($method, $body, $timeout = 15) {
    Invoke-RestMethod -Uri "$api/$method" -Method Post -Body ($body | ConvertTo-Json -Compress -Depth 8) -ContentType 'application/json' -UseBasicParsing -TimeoutSec $timeout
}

try {
    $secureToken = Read-Host 'Tempel token BotFather' -AsSecureString
    $token = (New-Object System.Net.NetworkCredential -ArgumentList @('bot', $secureToken)).Password.Trim()
    if ($token -notmatch '^\d{5,16}:[A-Za-z0-9_-]{25,100}$') { throw 'INVALID_TOKEN_FORMAT' }
    $api = "https://api.telegram.org/bot$token"
    $bot = Invoke-BotApi 'getMe' @{}
    if (-not $bot.ok -or -not $bot.result.is_bot) { throw 'BOT_AUTH_FAILED' }
    $webhook = Invoke-BotApi 'getWebhookInfo' @{}
    if (-not $webhook.ok -or $webhook.result.url) { throw 'WEBHOOK_ACTIVE_OR_UNKNOWN' }

    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $relayKey = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
    Write-Host "Bot: @$($bot.result.username)"
    Write-Host ('Kode pasangan VPS Windows: ' + [string]$bot.result.id + '.' + $relayKey)
    [void](Read-Host 'Masukkan kode hanya di dashboard UJANG. Setelah dipasangkan tekan Enter')
    Clear-Host

    $relay = 'https://autonomous-ai-agent-system.dinamis-id-shop.workers.dev/api/telegram-webhook'
    $relayHeaders = @{'X-Telegram-Bot-Api-Secret-Token' = $relayKey}
    $offset = 0
    $since = [int64][Math]::Floor(([datetime]::UtcNow - [datetime]'1970-01-01').TotalSeconds)
    Write-Host 'Terhubung ke polling. Kirim /start baru di Telegram.'
    while ($true) {
        $updates = Invoke-BotApi 'getUpdates' @{offset=$offset; timeout=20; allowed_updates=@('message')} 30
        foreach ($update in $updates.result) {
            $message = $update.message
            if ($null -ne $message.text -and $message.date -ge $since) {
                $body = $update | ConvertTo-Json -Compress -Depth 16
                $stored = Invoke-RestMethod -Uri $relay -Method Post -Headers $relayHeaders -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -UseBasicParsing -TimeoutSec 15
                if ($stored.status -notin @('STORED','DUPLICATE')) { throw 'UJANG_SAVE_FAILED' }
                Write-Host "Pesan tercatat di UJANG. ID update: $($update.update_id)"
                if ($stored.status -eq 'STORED' -and $message.chat.type -eq 'private' -and $message.text -eq '/start') {
                    [void](Invoke-BotApi 'sendMessage' @{chat_id=$message.chat.id; text='Bot Telegram UJANG aktif. Pesan uji diterima.'})
                }
            }
            $offset = $update.update_id + 1
        }
    }
} catch {
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
        Write-Host "Permintaan gagal. HTTP $([int]$_.Exception.Response.StatusCode)"
    } elseif ($_.Exception.Message -eq 'WEBHOOK_ACTIVE_OR_UNKNOWN') {
        Write-Host 'Webhook masih aktif atau status tidak diketahui. Polling dihentikan.'
    } else {
        Write-Host 'Polling dihentikan. Periksa token, koneksi VPS, dan kode pasangan.'
    }
} finally {
    Remove-Variable token,secureToken,api,relayKey,relayHeaders,bytes -ErrorAction SilentlyContinue
}
