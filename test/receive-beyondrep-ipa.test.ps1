$ErrorActionPreference = 'Stop'
$root = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$destination = Join-Path $root 'desktop'
$state = Join-Path $root 'state'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$fixture = Join-Path $root 'fixture.ipa'
[IO.File]::WriteAllText($fixture, 'fixture bytes')
$mock = @{sha = ('a' * 40); hash = (Get-FileHash -LiteralPath $fixture).Hash.ToLowerInvariant()
    downloads = 0; failDownload = $true}

Set-Item Function:gh ({
    $global:LASTEXITCODE = 0
    if ($args[0] -ceq 'api') {
        '{"artifacts":[{"name":"BeyondRep-iPhone-IPA","expired":false}]}'
    } elseif ($args[1] -ceq 'list') {
        @(@{ databaseId = 17; headSha = $mock.sha; headBranch = 'main'
            updatedAt = '2026-12-11T00:00:00Z'; url = 'https://github.com/example' }) | ConvertTo-Json -AsArray
    } elseif ($args[1] -ceq 'download') {
        $mock.downloads++
        if ($mock.failDownload) {
            $global:LASTEXITCODE = 1
            return
        }
        $stage = $args[-1]
        Copy-Item -LiteralPath $fixture -Destination (Join-Path $stage 'BeyondRep.ipa')
        @{
            sourceCommit = $mock.sha; distribution = 'sideloadly-unsigned'
            bundleIdentifier = 'com.robert.repwright'; marketingVersion = '1.5.1'
            buildNumber = '9'; ipaSha256 = $mock.hash
        } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $stage 'BeyondRep-manifest.json')
    } else {
        throw 'Unexpected gh arguments'
    }
}.GetNewClosure())

try {
    $receiver = Join-Path $PSScriptRoot '../scripts/receive-beyondrep-ipa.ps1'
    try {
        & $receiver -Destination $destination -StateDirectory $state
        throw 'Expected the interrupted download to fail'
    } catch {
        if ($_.Exception.Message -notmatch 'GitHub request failed') { throw }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $state 'pending.json'))) { throw 'Pending record lost' }
    if (Get-ChildItem -LiteralPath $destination) { throw 'Incomplete file reached Desktop' }

    $mock.failDownload = $false
    $delivered = & $receiver -Destination $destination -StateDirectory $state
    if ((Get-FileHash -LiteralPath $delivered).Hash -ine $mock.hash) { throw 'Delivery checksum failed' }
    if (-not (Test-Path -LiteralPath (Join-Path $state 'delivered-17.json'))) { throw 'Delivery receipt missing' }
    if (Test-Path -LiteralPath (Join-Path $state 'pending.json')) { throw 'Pending record remains after delivery' }
    & $receiver -Destination $destination -StateDirectory $state
    if ($mock.downloads -ne 2) { throw 'Completed delivery was downloaded again' }

    Set-Content -LiteralPath $delivered 'existing different data'
    try {
        & $receiver -Destination $destination -StateDirectory $state
        throw 'Expected conflicting destination to stop'
    } catch {
        if ($_.Exception.Message -notmatch 'existing delivery has different contents') { throw }
    }
    if ((Get-Content -LiteralPath $delivered) -ne 'existing different data') { throw 'Existing file was overwritten' }
    'PASS: interrupted download, retry, checksum, receipt, duplicate prevention and preservation'
} finally {
    $resolvedRoot = (Resolve-Path -LiteralPath $root).Path
    if ($resolvedRoot -ceq $root -and [IO.Path]::GetFileName($resolvedRoot) -match '^[a-f0-9-]{36}$') {
        Remove-Item -LiteralPath $resolvedRoot -Recurse -Force
    }
}
