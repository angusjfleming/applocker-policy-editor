#!/usr/bin/env bash
# Makes the sample apps that the Add rule tests read. The results are committed, so this only needs
# running to change them. Needs: osslsigncode, wixl, mingw-w64, openssl, zip (all in Ubuntu).
# The certificates are made here and thrown away. No PC trusts them.
set -euo pipefail
out=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

certificate() { # name, subject
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -keyout "$1.key" -out "$1.pem" -subj "$2" \
    -addext extendedKeyUsage=codeSigning -utf8 2>/dev/null
}
certificate contoso '/C=GB/ST=Greater London/L=London/O=Contoso, Ltd/CN=Contoso Apps'
certificate fabrikam '/C=US/ST=Washington/L=Redmond/O=Fabrikam Inc/CN=Fabrikam'
sign() { osslsigncode sign -certs "$1.pem" -key "$1.key" -h sha256 -in "$2" -out "$out/$3" >/dev/null; }

cat > version.rc <<'RC'
1 VERSIONINFO
FILEVERSION 2,5,1,300
PRODUCTVERSION 2,5,0,0
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904b0"
    BEGIN
      VALUE "ProductName", "Contoso Tools\256"
      VALUE "OriginalFilename", "ContosoTool.exe"
      VALUE "FileVersion", "2.5 beta"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x0409, 1200
  END
END
RC
echo 'int start(void) { return 0; }' > app.c
gcc=x86_64-w64-mingw32-gcc
x86_64-w64-mingw32-windres version.rc version.o
$gcc -s -nostdlib -Wl,--no-insert-timestamp -e start app.c version.o -o tool.exe
$gcc -s -nostdlib -Wl,--no-insert-timestamp -e start app.c -o plain.exe
$gcc -s -shared -nostdlib -Wl,--no-insert-timestamp -e start app.c version.o -o tool.dll
sign contoso tool.exe signed.exe
sign fabrikam tool.exe signed-by-fabrikam.exe
sign contoso plain.exe signed-no-version.exe
sign contoso tool.dll signed.dll
# An odd length checks the padding rule.
{ cat tool.exe; printf 'xyz'; } > "$out/unsigned.exe"

cat > setup.wxs <<'WXS'
<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">
  <Product Id="6F9619FF-8B86-D011-B42D-00C04FC964FF" Name="Contoso Setup" Language="1033" Version="3.1.4"
    Manufacturer="Contoso, Ltd" UpgradeCode="7F9619FF-8B86-D011-B42D-00C04FC964FF">
    <Package InstallerVersion="200" Compressed="yes" />
    <Directory Id="TARGETDIR" Name="SourceDir">
      <Component Id="Main" Guid="8F9619FF-8B86-D011-B42D-00C04FC964FF"><File Id="App" Source="plain.exe" /></Component>
    </Directory>
    <Feature Id="All" Level="1"><ComponentRef Id="Main" /></Feature>
  </Product>
</Wix>
WXS
wixl -o setup.msi setup.wxs
osslsigncode sign -certs contoso.pem -key contoso.key -h sha256 -add-msi-dse -in setup.msi -out "$out/signed.msi" >/dev/null

printf "Write-Output 'hello'\r\n" > "$out/unsigned.ps1"
# Real script signatures are the same data in base64, so borrow the one from the program.
osslsigncode extract-signature -in "$out/signed.exe" -out script.p7 >/dev/null
{
  printf "Write-Output 'hello'\r\n\r\n# SIG # Begin signature block\r\n"
  base64 -w 64 script.p7 | sed 's/^/# /; s/$/\r/'
  printf '# SIG # End signature block\r\n'
} > "$out/signed.ps1"

mkdir package
cat > package/AppxManifest.xml <<'XML'
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10">
  <Identity Name="Contoso.Notes" Publisher="CN=Contoso Apps, O=&quot;Contoso, Ltd&quot;, L=London, C=GB" Version="1.2.3.0" ProcessorArchitecture="x64" />
</Package>
XML
echo 'Not a real signature. The app only checks that there is one.' > package/AppxSignature.p7x
rm -f "$out/signed.msix" "$out/unsigned.msix"
(cd package && zip -qX "$out/signed.msix" AppxManifest.xml AppxSignature.p7x && zip -qX "$out/unsigned.msix" AppxManifest.xml)
