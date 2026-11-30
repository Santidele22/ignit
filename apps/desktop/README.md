# Ignit Desktop (Tauri v2)

Aplicación de escritorio oficial de **Ignit** construida con Tauri v2 (Rust + WebView nativo) sobre la aplicación web SSR (`web/`).

## URLs objetivo

- **Desarrollo (`debug`)**: `http://localhost:4321/biblioteca`
- **Producción (`release`)**: `https://ignit.ignit677.workers.dev/biblioteca`
- **Override opcional**: variable de entorno `IGNIT_DESKTOP_URL`

## Desarrollo local

1. Levantar `backend/` y `web/` (por ejemplo `./scripts/dev.sh --no-docker` desde la raíz).
2. Ejecutar la app desktop en modo desarrollo:
   ```bash
   cd apps/desktop/src-tauri
   cargo tauri dev
   ```

## Tests y checks

```bash
cd apps/desktop/src-tauri
cargo test && cargo check
```

## Build de instaladores Linux (.pkg.tar.zst, .deb, .AppImage)

Desde la raíz del repo (requiere `cargo-tauri` y `makepkg` en Arch/EndeavourOS):

```bash
./apps/desktop/scripts/build-linux-packages.sh
```

Esto genera:
- **Arch / EndeavourOS / Manjaro**: `apps/desktop/src-tauri/target/release/bundle/arch/ignit-desktop-<version>-1-x86_64.pkg.tar.zst` (sincronizado a `web/public/downloads/`)
- **Debian / Ubuntu / Mint**: `apps/desktop/src-tauri/target/release/bundle/deb/Ignit_<version>_amd64.deb` (sincronizado a `web/public/downloads/`)
- **Portable (cualquier distro)**: `apps/desktop/src-tauri/target/release/bundle/appimage/Ignit_<version>_amd64.AppImage` (para subir a GitHub Releases)

### Instalar en Arch Linux

```bash
sudo pacman -U ./apps/desktop/src-tauri/target/release/bundle/arch/ignit-desktop-0.1.0-1-x86_64.pkg.tar.zst
```

### Instalar lanzador local sin empaquetar (desarrollo)

```bash
./apps/desktop/scripts/install-linux-desktop.sh
```
