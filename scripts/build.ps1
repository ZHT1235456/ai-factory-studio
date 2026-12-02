$ErrorActionPreference='Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  function Run-Step([scriptblock]$task) { & $task; if ($LASTEXITCODE -ne 0) { throw "Build step failed ($LASTEXITCODE)" } }
  Run-Step { npm.cmd ci --no-audit --no-fund }
  Run-Step { npm.cmd test }
  Run-Step { npm.cmd run headless }
  Run-Step { cargo check --locked --manifest-path src-tauri/Cargo.toml --target x86_64-pc-windows-msvc }
  Run-Step { npm.cmd run tauri -- build --no-bundle --target x86_64-pc-windows-msvc }
  $exe='src-tauri/target/x86_64-pc-windows-msvc/release/ai-factory-studio.exe'
  New-Item -ItemType Directory -Force 'release','docs/verification' | Out-Null
  Copy-Item -LiteralPath $exe -Destination 'release/AI-Factory-Studio.exe' -Force
  $built=Get-Item 'release/AI-Factory-Studio.exe'
  $hasher=[Security.Cryptography.SHA256]::Create()
  $stream=[IO.File]::OpenRead($built.FullName)
  try { $digest=[BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-','') }
  finally { $stream.Dispose(); $hasher.Dispose() }
  $stamp=[ordered]@{name=$built.Name;version=(Get-Content -Raw 'package.json' | ConvertFrom-Json).version;target='x86_64-pc-windows-msvc';bytes=$built.Length;sha256=$digest;utc=[DateTime]::UtcNow.ToString('o');rust=(rustc --version);node=(node --version);source_head=(git rev-parse HEAD)}
  [IO.File]::WriteAllText((Join-Path (Get-Location) 'docs/verification/build.json'),($stamp|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
  $stamp | Format-List
} finally { Pop-Location }
