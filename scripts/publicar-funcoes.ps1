# Publica as Edge Functions com o CODIGO INTEIRO do repositorio (03/12/26).
#
# Ate aqui 14 das 18 funcoes no ar eram um atalho de uma linha que buscava o codigo no GitHub raw. Com o
# repositorio privado, o atalho para de funcionar. Este script sobe a pasta de cada funcao (com o
# _compartilhado e o cockpit.js junto), e o servidor deixa de depender do GitHub.
#
# Uso (na raiz do repositorio, depois de `npx supabase login`):
#   powershell -File scripts\publicar-funcoes.ps1 geocode        -> uma funcao (comece por esta)
#   powershell -File scripts\publicar-funcoes.ps1 todas          -> as 15 que dependem do GitHub, em ordem
#
# verify_jwt conferido no ar em 03/12/26 (list_edge_functions). Errar este valor derruba robo e webhook:
# quem esta em $semJwt e chamado sem sessao (cron, HubSpot, robos do GitHub).
param([Parameter(Mandatory = $true)][string]$Qual)

$projeto = 'mxyjvijclhlxrlafqcrz'
$semJwt = @('localizar-municao', 'hubspot-lead-webhook-latlong', 'push-fila', 'hubspot-activity-sync',
  'clientes-sync', 'reciclagem-automatica', 'cockpit-robo', 'cockpit-dados', 'negocio-vira-ponto')
# do menos usado para o mais usado: se algo der errado, aparece cedo e em pouca gente
$ordem = @('geocode', 'localizar-municao', 'criar-usuario', 'assumir-negocio', 'hubia', 'clientes-sync',
  'hubspot-activity-sync', 'hubspot-lead-webhook-latlong', 'reciclagem-automatica', 'cockpit-robo',
  'push-fila', 'fila-tarefas', 'cockpit-dados', 'cockpit-api', 'hubspot-sync')
$todas = $ordem + @('negocio-vira-ponto', 'revogar-usuario', 'google-calendar')

if ($Qual -eq 'todas') { $lista = $ordem }
elseif ($todas -contains $Qual) { $lista = @($Qual) }
else { Write-Host "Funcao desconhecida: $Qual"; exit 1 }

foreach ($f in $lista) {
  if (-not (Test-Path "supabase\functions\$f\index.ts")) { Write-Host "Sem pasta: $f"; exit 1 }
  $extra = @()
  if ($semJwt -contains $f) { $extra = @('--no-verify-jwt') }
  Write-Host "== $f $extra"
  & npx supabase functions deploy $f --project-ref $projeto --use-api @extra
  if ($LASTEXITCODE -ne 0) { Write-Host "PAROU em $f (as anteriores ja subiram; as seguintes nao)"; exit 1 }
}
Write-Host "Pronto: $($lista -join ', ')"
