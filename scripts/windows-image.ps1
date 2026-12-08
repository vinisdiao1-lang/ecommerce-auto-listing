param(
  [Parameter(Mandatory=$true)][string]$Source,
  [string]$Destination,
  [int]$Width = 0
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$image = [System.Drawing.Image]::FromFile($Source)
try {
  if (-not $Destination) {
    @{ width = $image.Width; height = $image.Height } | ConvertTo-Json -Compress
    return
  }
  $height = [Math]::Max(1, [int][Math]::Round($image.Height * ($Width / $image.Width)))
  $bitmap = New-Object System.Drawing.Bitmap -ArgumentList $Width,$height
  try {
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
      $graphics.Clear([System.Drawing.Color]::White)
      $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.DrawImage($image, 0, 0, $Width, $height)
    } finally { $graphics.Dispose() }
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg' | Select-Object -First 1
    $encoding = New-Object System.Drawing.Imaging.EncoderParameters -ArgumentList 1
    try {
      $quality = [System.Drawing.Imaging.Encoder]::Quality
      $encoding.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter -ArgumentList $quality,([long]87)
      $bitmap.Save($Destination, $codec, $encoding)
    } finally { $encoding.Dispose() }
  } finally { $bitmap.Dispose() }
} finally { $image.Dispose() }
