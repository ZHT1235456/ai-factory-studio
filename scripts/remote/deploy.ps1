param([ValidateSet('lab-zht','lab-zht-wifi')][string]$Alias='lab-zht',[string]$TrainPython='python3',[string]$GpuPython='python3',[int]$ServicePort=18609)
$ErrorActionPreference='Stop'
foreach ($p in @($TrainPython,$GpuPython)) {if ($p -notmatch '^[a-zA-Z0-9_./-]+$') {throw 'Interpreter must be a path without shell metacharacters'}}
if ($ServicePort -lt 1 -or $ServicePort -gt 65535) {throw 'Invalid port'}
$identity=@(ssh -o BatchMode=yes $Alias 'whoami && hostname && nvidia-smi --query-gpu=index,name,memory.total --format=csv,noheader')
if (($identity.Count -lt 3) -or $identity[0] -ne 'zht' -or $identity[1] -ne 'dell') {throw 'Unexpected server identity'}
$identity
Push-Location (Resolve-Path (Join-Path $PSScriptRoot '../..'))
try {
  npm.cmd run headless
  if($LASTEXITCODE){throw 'Headless build failed'}
  $homeDir=(ssh $Alias 'mktemp -d /home/zht/ai-factory-studio-XXXXXX').Trim()
  if($homeDir -notmatch '^/home/zht/ai-factory-studio-[A-Za-z0-9]+$'){throw 'Cannot allocate isolated working directory'}
  $dest=$Alias+':'+$homeDir+'/'
  scp -qr dist-headless world_model backend scripts datasets experiments $dest
  if($LASTEXITCODE){throw 'Upload failed'}
  $archiveDir=Join-Path ([IO.Path]::GetTempPath()) ('factory-node-'+[Guid]::NewGuid().ToString('n'))
  [IO.Directory]::CreateDirectory($archiveDir)|Out-Null
  npm.cmd pack node-linux-x64@22.15.0 --pack-destination $archiveDir --silent
  if($LASTEXITCODE){throw 'Could not prepare the headless Linux Node runtime'}
  $archive=Join-Path $archiveDir 'node-linux-x64-22.15.0.tgz'
  scp -q $archive ($Alias+':'+$homeDir+'/node-runtime.tgz')
  if($LASTEXITCODE){throw 'Runtime upload failed'}
  $cmd="cd $homeDir && mkdir -p runtime && tar -xzf node-runtime.tgz -C runtime package/bin/node && export UV_CACHE_DIR=$homeDir/runtime/uv-cache && uv venv --python /usr/bin/python3 runtime/api-env && uv pip install --python runtime/api-env/bin/python fastapi uvicorn websockets numpy && tmux new-session -d -s factory-$(Split-Path -Leaf $homeDir) 'FACTORY_PORT=$ServicePort FACTORY_NODE=$homeDir/runtime/package/bin/node FACTORY_SERVICE_PYTHON=$homeDir/runtime/api-env/bin/python FACTORY_TRAIN_PYTHON=$TrainPython FACTORY_GPU_PYTHON=$GpuPython bash scripts/remote/serve.sh > runtime/api.log 2>&1'"
  ssh $Alias $cmd
  if($LASTEXITCODE){throw 'Remote setup failed'}
  ssh $Alias "cd $homeDir && python3 scripts/remote/check_service.py $ServicePort"
  if($LASTEXITCODE){throw 'Remote service did not pass its authenticated health check'}
  $token=(ssh $Alias "cat $homeDir/runtime/service.token")
  if($token.Length -lt 24){throw 'Service did not start'}
  $appdir=Join-Path $env:APPDATA 'studio.aifactory.desktop'
  [IO.Directory]::CreateDirectory($appdir)|Out-Null
  $profile=Join-Path $appdir 'lab.json'
  if (Test-Path -LiteralPath $profile) {$profile=Join-Path $appdir ((Split-Path -Leaf $homeDir)+'.json')}
  [IO.File]::WriteAllText($profile,(@{alias=$Alias;port=$ServicePort;token=$token}|ConvertTo-Json),[Text.UTF8Encoding]::new($false))
  Write-Output "Remote directory $homeDir. Local connection profile $profile."
} finally {Pop-Location}
