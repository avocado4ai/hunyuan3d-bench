# AGENTS.md

Guidance for AI coding agents working in this repository (Claude Code reads it via `CLAUDE.md`).

## What this is

A FastAPI + vanilla-JS tool for testing the ComfyUI + Hunyuan3D-2.1 pipeline on host `susu`: upload an image, get back a textured/untextured GLB 3D model. It is a thin orchestrator in front of an already-running ComfyUI instance — it does not run any ML itself.

## Commands

```bash
# Run backend locally (frontend is served by the backend at /)
cd backend && pip install -r requirements.txt
uvicorn main:app --reload --port 8034

# Build and run the real deployment
cd ~/susu-apps/hunyuan3d-bench
cp .env.example .env   # edit if needed
docker compose up -d --force-recreate

# Tail logs / rebuild after a backend change
docker compose up -d --build
docker logs -f hunyuan3d-bench
```

There is no test suite, linter, or frontend build step — `frontend/` is served as static files directly (vanilla JS/CSS/HTML, RTL Hebrew UI).

## Architecture

**Single FastAPI app (`backend/main.py`)** that proxies work to a separately-running ComfyUI server — it holds no models and does no GPU work itself:

1. `POST /api/jobs` — accepts image(s) + mode (`geometry` or `full_pbr`) + optional params → preprocesses the first image to a 500×500 RGBA PNG → `POST`s it to ComfyUI's `/upload/image` → loads the matching workflow template from `backend/templates/`, patches in the uploaded image name and any param overrides, submits it to ComfyUI's `/prompt` → returns a job immediately with status `queued`. The actual run happens in an `asyncio.create_task` background job (`process_job`), not in the request handler.
2. `GET /api/jobs/{id}` — polls job state from disk.
3. `GET /api/jobs/{id}/file` — serves the resulting `.glb`, checking `MEDIA_DIR` first and falling back to `COMFYUI_OUTPUT_DIR`.
4. Job state is plain JSON files under `STATE_DIR` (`/app/state`, a docker volume) — one file per job ID, no database.

**Workflow templates** (`backend/templates/geometry_only.json`, `full_pbr.json`) are raw ComfyUI API-format graphs, keyed by stringified node ID. `apply_params_to_workflow()` walks the graph by `class_type` (not by node ID, except the `full_pbr` GLB-fallback path below) to patch in the input image and any user-supplied overrides:
- `Hy3D21LoadImageWithTransparency` — the uploaded image name
- `Hy3D21MeshGenerator` — `steps`, `guidance_scale`, `seed`
- `Hy3D21VAEDecode` — `octree_resolution`
- `Hy3DMultiViewsGenerator` (full_pbr only) — `view_size`, `steps`, `guidance_scale`, `texture_size`, `seed`
- `Hy3D21ExportMesh` — `filename_prefix`

If you add a new tunable param, it needs to go in three places: `JobParams`, the FastAPI form param list on `create_job`, and a branch in `apply_params_to_workflow`.

**`full_pbr` output quirk**: the `Hy3DInPaint` node (node id `"10"` in `full_pbr.json`) writes its GLB straight to ComfyUI's own output folder and does **not** register it in `/history`, unlike the geometry path. `extract_output_filename()` tries several known history shapes (`3d`, `trimesh`, `output_glb_path`) first; if none match and mode is `full_pbr`, `process_job` falls back to re-reading `full_pbr.json`'s `output_mesh_name` input and checking for that file directly in `COMFYUI_OUTPUT_DIR` (mounted read-only from susu's ComfyUI output dir). If the inpaint node is ever moved to a different node ID or its `output_mesh_name` default changes, update the `"10"` lookup in `process_job`.

**Two ComfyUI endpoints, by design**: `COMFY_DIRECT_URL` (`:8189`) is used for health-type checks that must never trigger GPU activation; `COMFY_PROMPT_URL` (`:8188`, the activation socket) is what actually receives uploads and prompt submissions. See the global port-binding rule about never polling an activation socket for health — this app's own `/healthz` only checks itself, not ComfyUI.

## Deployment context (susu)

- Bound to `127.0.0.1` + docker gateways only (`172.17.0.1`, `172.20.0.1`); Traefik is the only public door. Routing lives in Traefik's **file provider** (`~/susu-services/traefik/traefik-dynamic.yml`), not container labels — this compose file sets `traefik.enable: "false"` deliberately.
- Gated by Authelia: members of the `hunyuan3d-bench-users` group get one-factor (password) access; `admins` group gets catch-all two-factor access. Manage via `authz.py` on tikva (see README for exact commands, or use the `authelia-users` skill).
- Requires ComfyUI already running on susu with the `ComfyUI-Hunyuan3d-2-1` custom nodes and the Hunyuan3D-2.1 models installed (see README for exact model paths) — this repo assumes that environment exists and does not set it up.
- `/home/dev/media` is mounted read-only as `MEDIA_DIR`; ComfyUI's own output dir is separately mounted read-only as `COMFYUI_OUTPUT_DIR` for the full_pbr fallback above.
