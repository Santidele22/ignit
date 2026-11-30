#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$DESKTOP_DIR/../.." && pwd)"
TAURI_DIR="$DESKTOP_DIR/src-tauri"
ARCH_SRC_DIR="$DESKTOP_DIR/packaging/arch"
WEB_DOWNLOADS_DIR="$REPO_ROOT/web/public/downloads"

SKIP_TAURI_BUILD=0
SYNC_WEB_DOWNLOADS=1

for arg in "$@"; do
  case "$arg" in
    --skip-tauri-build)
      SKIP_TAURI_BUILD=1
      ;;
    --no-sync-web)
      SYNC_WEB_DOWNLOADS=0
      ;;
    *)
      echo "Uso: $0 [--skip-tauri-build] [--no-sync-web]" >&2
      exit 1
      ;;
  esac
done

VERSION="$(node -e "const fs=require('fs'); console.log(JSON.parse(fs.readFileSync(process.argv[1],'utf8')).version);" "$TAURI_DIR/tauri.conf.json")"
if [[ -z "$VERSION" ]]; then
  echo "No se pudo leer la versión desde $TAURI_DIR/tauri.conf.json" >&2
  exit 1
fi

if [[ "$SKIP_TAURI_BUILD" -eq 0 ]]; then
  echo "==> Compilando Ignit Desktop v$VERSION (Tauri v2: .deb + .AppImage)..."
  (cd "$TAURI_DIR" && NO_STRIP=true APPIMAGE_EXTRACT_AND_RUN=1 cargo tauri build --bundles deb,appimage)
fi

BIN_PATH="$TAURI_DIR/target/release/ignit-desktop"
DEB_PATH="$TAURI_DIR/target/release/bundle/deb/Ignit_${VERSION}_amd64.deb"
APPIMAGE_PATH="$TAURI_DIR/target/release/bundle/appimage/Ignit_${VERSION}_amd64.AppImage"

if [[ ! -x "$BIN_PATH" ]]; then
  echo "Binario no encontrado en $BIN_PATH" >&2
  exit 1
fi

ARCH_STAGE_DIR="$TAURI_DIR/target/release/bundle/arch"
rm -rf "$ARCH_STAGE_DIR"
mkdir -p "$ARCH_STAGE_DIR"

sed "s/^pkgver=.*/pkgver=$VERSION/" "$ARCH_SRC_DIR/PKGBUILD" > "$ARCH_STAGE_DIR/PKGBUILD"
cp "$BIN_PATH" "$ARCH_STAGE_DIR/ignit-desktop"
cp "$ARCH_SRC_DIR/ignit.desktop" "$ARCH_STAGE_DIR/ignit.desktop"
cp "$TAURI_DIR/icons/32x32.png" "$ARCH_STAGE_DIR/icon-32.png"
cp "$TAURI_DIR/icons/128x128.png" "$ARCH_STAGE_DIR/icon-128.png"
cp "$TAURI_DIR/icons/128x128@2x.png" "$ARCH_STAGE_DIR/icon-256.png"
cp "$TAURI_DIR/icons/icon.png" "$ARCH_STAGE_DIR/icon-512.png"

if ! command -v makepkg >/dev/null 2>&1; then
  echo "makepkg no está disponible en este sistema; no se puede generar el paquete .pkg.tar.zst." >&2
  exit 1
fi

echo "==> Empaquetando para Arch Linux (.pkg.tar.zst)..."
(cd "$ARCH_STAGE_DIR" && PKGDEST="$ARCH_STAGE_DIR" BUILDDIR="$ARCH_STAGE_DIR/build" makepkg -f --noconfirm)

ARCH_PKG_PATH="$ARCH_STAGE_DIR/ignit-desktop-${VERSION}-1-x86_64.pkg.tar.zst"
if [[ ! -f "$ARCH_PKG_PATH" ]]; then
  echo "No se generó el paquete esperado en $ARCH_PKG_PATH" >&2
  exit 1
fi

MAX_CF_BYTES=$((25 * 1024 * 1024))
if [[ "$SYNC_WEB_DOWNLOADS" -eq 1 ]]; then
  mkdir -p "$WEB_DOWNLOADS_DIR"
  for artifact in "$DEB_PATH" "$ARCH_PKG_PATH"; do
    if [[ ! -f "$artifact" ]]; then
      echo "Artefacto faltante para sincronizar a web/public/downloads: $artifact" >&2
      exit 1
    fi
    size_bytes="$(stat -c%s "$artifact")"
    if (( size_bytes >= MAX_CF_BYTES )); then
      echo "Error: $(basename "$artifact") pesa $size_bytes bytes (>= 25 MiB, límite de Cloudflare Workers Assets)." >&2
      exit 1
    fi
    cp -f "$artifact" "$WEB_DOWNLOADS_DIR/$(basename "$artifact")"
  done
  echo "==> Sincronizados en $WEB_DOWNLOADS_DIR:"
  ls -lh "$WEB_DOWNLOADS_DIR/ignit-desktop-${VERSION}-1-x86_64.pkg.tar.zst" "$WEB_DOWNLOADS_DIR/Ignit_${VERSION}_amd64.deb"
fi

echo ""
echo "==> Artefactos Linux generados (v$VERSION):"
ls -lh "$ARCH_PKG_PATH" "$DEB_PATH" "$APPIMAGE_PATH" 2>/dev/null || true
