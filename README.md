# Hunyuan3D 2.1 Bench

Frontend tool for testing the ComfyUI + Hunyuan3D-2.1 pipeline: upload an image → get a GLB 3D model.

## Modes

| Mode | Description | Est. Time | VRAM Peak |
|------|-------------|-----------|-----------|
| **Geometry-only** | Mesh only, no textures | ~60s | ~10 GB |
| **Full PBR** | Geometry + 6-view PaintPBR textures + inpaint | ~300s | ~29 GB |

## Quick Start

```bash
cd ~/susu-apps/hunyuan3d-bench
cp .env.example .env   # edit if needed
docker compose up -d --force-recreate
```

Open: `https://hunyuan3d-bench.susu.avocado4ai.com` (Authelia login required)

## Architecture

- **Backend**: FastAPI on `ai-net` (port 8034)
  - `POST /api/jobs` — upload images + params → preprocess to 500×500 RGBA → ComfyUI `/upload/image` → submit workflow → return job ID
  - `GET /api/jobs/<id>` — poll status
  - `GET /api/jobs/<id>/file` — serve GLB from `/home/dev/media`
  - Job state persisted as JSON in `/app/state` (docker volume)
- **Frontend**: Static SPA (vanilla JS, RTL Hebrew)
  - Drag-drop multi-image upload
  - Mode selector + advanced params
  - Live status cards with `<model-viewer>` for GLB preview
- **Deployment**: Traefik file provider (`traefik-dynamic.yml`), Authelia, Pi-hole, healthcheck on `/healthz`

## Requirements on susu

- ComfyUI running with `ComfyUI-Hunyuan3d-2-1` custom nodes
- Models in `ComfyUI/models/`:
  - `diffusion_models/hunyuan3d-dit-v2-1.fp16.ckpt`
  - `vae/hunyuan3d-vae-v2-1.fp16.ckpt`
  - `hunyuan3d-paintpbr-v2-1/` (for Full PBR mode)
- Output directory: `/home/dev/media` (mounted read-only into container)

## Workflow Templates

Based on existing workflows in `~/susu-services/comfyui_mcp/workflows/`:
- `geometry_only.json` → `hunyuan3d_test.json`
- `full_pbr.json` → `hunyuan3d_full_pbr.json`

## Development

```bash
# Backend only
cd backend && pip install -r requirements.txt
uvicorn main:app --reload --port 8034

# Frontend served by backend at /
```