# Downloads only completed main-branch packages from the existing public workflow.
[CmdletBinding()]
param(
    [string]$Destination = (Join-Path $env:OneDrive 'Desktop\App Builds\BeyondRep'),
    [string]$StateDirectory = (Join-Path $env:LOCALAPPDATA 'BeyondRep\IpaDelivery')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repo = 'robertrichards45/repwright'
$artifactName = 'BeyondRep-iPhone-IPA'
$utf8 = [Text.UTF8Encoding]::new($false)

function Invoke-GitHub {
    param([string[]]$Arguments)
    $result = & gh @Arguments
    if ($LASTEXITCODE -ne 0) { throw 'GitHub request failed. The next run can retry.' }
    return $result
}

function Save-Record {
    param([string]$Path, [object]$Record)
    $temp = "$Path.tmp"
    [IO.File]::WriteAllText($temp, ($Record | ConvertTo-Json -Depth 6), $utf8)
    [IO.File]::Move($temp, $Path, $true)
}

if (-not (Test-Path -LiteralPath $Destination -PathType Container)) {
    throw "The configured BeyondRep delivery folder is unavailable: $Destination"
}
$Destination = (Resolve-Path -LiteralPath $Destination).Path
New-Item -ItemType Directory -Path $StateDirectory -Force | Out-Null
$StateDirectory = (Resolve-Path -LiteralPath $StateDirectory).Path
$lock = [IO.File]::Open((Join-Path $StateDirectory 'delivery.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$pendingPath = Join-Path $StateDirectory 'pending.json'
$staging = Join-Path $StateDirectory 'download'
try {
    $runs = Invoke-GitHub @('run', 'list', '--repo', $repo, '--workflow', 'ios.yml',
        '--branch', 'main', '--status', 'success', '--limit', '10',
        '--json', 'databaseId,headSha,headBranch,updatedAt,url') | ConvertFrom-Json
    if ($null -eq $runs) {
        Write-Output "No successful main-branch IPA build was found."
        return
    }
    foreach ($run in @($runs)) {
        if ($run.headBranch -cne 'main' -or $run.headSha -cnotmatch '^[a-f0-9]{40}$') {
            throw 'Unexpected workflow provenance.'
        }
        $receipt = Join-Path $StateDirectory "delivered-$($run.databaseId).json"
        if (Test-Path -LiteralPath $receipt) {
            $previous = Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json
            if ((Test-Path -LiteralPath $previous.destination -PathType Leaf) -and
                (Get-FileHash -LiteralPath $previous.destination -Algorithm SHA256).Hash -ieq $previous.ipaSha256) {
                if (Test-Path -LiteralPath $pendingPath) { Remove-Item -LiteralPath $pendingPath }
                return
            }
        }

        $runStage = Join-Path $staging "$($run.databaseId)"
        $ipa = Join-Path $runStage 'BeyondRep.ipa'
        $manifest = Join-Path $runStage 'BeyondRep-manifest.json'
        if (-not ((Test-Path -LiteralPath $ipa) -and (Test-Path -LiteralPath $manifest))) {
            $artifacts = (Invoke-GitHub @('api', "repos/$repo/actions/runs/$($run.databaseId)/artifacts") |
                ConvertFrom-Json).artifacts
            if (-not ($artifacts | Where-Object { $_.name -ceq $artifactName -and -not $_.expired })) { continue }
            New-Item -ItemType Directory -Path $runStage -Force | Out-Null
        }
        $record = [ordered]@{
            status = 'pending'; sourceCommit = $run.headSha; buildTimestamp = $run.updatedAt
            workflowUrl = $run.url; runId = $run.databaseId; artifact = $artifactName
        }
        Save-Record $pendingPath $record
        if (-not ((Test-Path -LiteralPath $ipa) -and (Test-Path -LiteralPath $manifest))) {
            foreach ($name in @($ipa, $manifest, (Join-Path $runStage 'BeyondRep-HealthKit.entitlements'))) {
                if (Test-Path -LiteralPath $name -PathType Leaf) { Remove-Item -LiteralPath $name }
            }
            Invoke-GitHub @('run', 'download', "$($run.databaseId)", '--repo', $repo,
                '--name', $artifactName, '--dir', $runStage) | Out-Null
        }
        if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) {
            throw 'The newest available IPA has no provenance manifest. A newer main-branch build is required.'
        }
        $build = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
        if ($build.sourceCommit -cne $run.headSha -or $build.distribution -cne 'sideloadly-unsigned' -or
            $build.bundleIdentifier -cne 'com.robert.repwright' -or $build.marketingVersion -notmatch '^\d{1,8}(\.\d{1,8}){1,2}$' -or
            $build.buildNumber -notmatch '^\d{1,12}(\.\d{1,12}){0,2}$' -or $build.ipaSha256 -cnotmatch '^[a-f0-9]{64}$') {
            throw 'The IPA build manifest does not match the expected repository, identity or release format.'
        }
        if ((Get-FileHash -LiteralPath $ipa -Algorithm SHA256).Hash -ine $build.ipaSha256) {
            Remove-Item -LiteralPath $ipa
            throw 'The IPA checksum failed. The next run will download it again.'
        }

        $shortCommit = $run.headSha.Substring(0, 8)
        $target = Join-Path $Destination "BeyondRep-$($build.marketingVersion)-build-$($build.buildNumber)-$shortCommit.ipa"
        $record.marketingVersion = $build.marketingVersion
        $record.buildNumber = $build.buildNumber
        $record.ipaSha256 = $build.ipaSha256
        $record.destination = $target
        Save-Record $pendingPath $record

        if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {
            $temporaryTarget = "$target.$($run.databaseId).part"
            [IO.File]::Copy($ipa, $temporaryTarget, $true)
            if ((Get-FileHash -LiteralPath $temporaryTarget -Algorithm SHA256).Hash -ine $build.ipaSha256) {
                Remove-Item -LiteralPath $temporaryTarget
                throw 'The destination copy failed verification.'
            }
            [IO.File]::Move($temporaryTarget, $target)
        }
        if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ine $build.ipaSha256) {
            throw 'An existing delivery has different contents. It was preserved.'
        }
        $record.status = 'delivered'
        $record.deliveredAt = [DateTimeOffset]::UtcNow.ToString('o')
        Save-Record $receipt $record
        Remove-Item -LiteralPath $pendingPath
        Write-Output $target
        return
    }
    Write-Output 'No unexpired main-branch IPA artifact was found.'
}
finally {
    $lock.Dispose()
}
